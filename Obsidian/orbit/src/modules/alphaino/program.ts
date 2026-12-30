import {
  BUILT_IN, cannot, codeOnly, drivers, requests,
  type AgentChangeOutcome, type AgentStepChange, type Driver, type DriverData, type Handoff, type RunKey, type Terms, type Why,
} from "../../contracts/agent.ts";
import { answerLength, chats, instructions, isTeamTurn, readingOf, readings, sendQuestion, turns, type Source } from "../../contracts/alphaino.ts";
import { answering, type Answering, type Draft } from "../../contracts/answer.ts";
import { askProgram, ownPi, piModelOf, type OwnPi, type PartWork, type PartWorker, type PiTools } from "../../contracts/crew.ts";
import { contextLimits, packer, privacy, type ContextPacket, type Packer, type PrivacyClassifier, type Reader, type Visibility } from "../../contracts/context.ts";
import { notePath } from "../../contracts/docmodel.ts";
import { fileRegister, registeredFiles, type FileRegister } from "../../contracts/document.ts";
import { modelDoor, type ModelAnswer, type ModelDoor } from "../../contracts/door.ts";
import type { Ask, NewRequest } from "../../contracts/mention.ts";
import { workers } from "../../contracts/services.ts";
import { getHelp, isSideEffectFreeRead, steps as toolStepsPoint, tools as toolDefs } from "../../contracts/tool.ts";
import { digest, Refusal, type AnyOperation, type Context, type Item, type Json, type Key, type Of, type Point, type Speaker } from "../../kernel/index.ts";
import { askingIn, isConfirmed, readQuestion, sentOf, sharedAtPublication } from "../../shared/agent/question.ts";
import { read as readPlace, type Place } from "../../shared/markdown/place.ts";
import type { ToolSpec } from "../../shared/model/session.ts";
import { noteTitle } from "../../shared/path.ts";
import { watchItems } from "../../shared/points.ts";
import { screens, toast, type Words } from "../../ui/index.ts";
import { keepSources } from "./chats.ts";
import { cite, unmarked } from "./cite.ts";
import { history, turnIn } from "./history.ts";
import { partWorker, startPart, SWARM_NEEDS_API, SWARM_TOOL } from "./part.ts";
import { pictures, type Attached } from "./pictures.ts";
import { questionFor, withQuestion, type Reading } from "./question.ts";
import { talk, truncateToolOutput, whyOf, type Ended, type Errand, type Talk, type ToolInvoke } from "./talk.ts";

const MOST_READ = 60_000;
/** Bytes by which the question may still grow, while the door waits, through what somebody types beside it. */
const ROOM = 4_000;
const PATIENCE = 5_000;
const PERSON_WAIT = 5_000, PERSON_PAUSE = 10;
const NOT_THERE = { zh: "所问的内容已修改或找不到，没有发给 Agent", en: "What the question is about has changed or can’t be found; nothing was sent to the agent" };
const OTHER_WORDS = { zh: "评论的文字与这个问题不一致，没有发给 Agent", en: "The comment doesn’t have the words of this question; nothing was sent to the agent" };
const PI_SYSTEM = "You are AlphainO, the agent that lives in Orbit, inside the person's own notes. Answer the question in the prompt, and call only the orbit_* tools offered to you when you need to read or change Orbit or ask the person.";

const MODEL_TOOLS: readonly ToolSpec[] = [
  { name: "help", description: toolDefs.help.what.en, parameters: toolDefs.help.input.json },
  { name: "read", description: toolDefs.read.what.en, parameters: toolDefs.read.input.json },
  { name: "change", description: toolDefs.change.what.en, parameters: toolDefs.change.input.json },
  {
    name: "ask",
    description: "Ask the person one clarifying question when only they know the answer. The run pauses without charge until they answer. Always provide your recommended defaultAnswer.",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string", description: "One concise question for the person" },
        defaultAnswer: { type: "string", description: "The answer you recommend if they just confirm" },
        options: { type: "array", items: { type: "string" }, description: "Optional short answer choices" },
      },
      required: ["question", "defaultAnswer"],
      additionalProperties: false,
    },
  },
];

const KEY_PREFIX = /^[a-z][a-z0-9-]*:/;
interface Rested { readonly revision: string; readonly private: boolean; readonly title: string }

function noteRead(input: Json | null | undefined, out: unknown): { readonly version: string; readonly path?: string; readonly file?: string } | null {
  if (!out || typeof out !== "object" || Array.isArray(out)) return null;
  const row = out as Record<string, unknown>;
  const version = row["version"], path = typeof row["path"] === "string" && row["path"] ? row["path"] : undefined;
  if (typeof version !== "string" || !version) return null;
  const passage = row["passage"] && typeof row["passage"] === "object" ? row["passage"] as Record<string, unknown> : undefined;
  const text = Array.isArray(row["blocks"]) || Array.isArray(row["headings"]) || typeof row["text"] === "string" || typeof passage?.["markdown"] === "string";
  if (!text) return null;
  if (path) return { version, path };
  if (typeof row["text"] !== "string" || !input || typeof input !== "object" || Array.isArray(input)) return null;
  const asked = input as Record<string, unknown>;
  const file = typeof asked["file"] === "string" ? asked["file"] : undefined;
  const inputPath = typeof asked["path"] === "string" ? asked["path"] : undefined;
  return file ? { version, file } : inputPath ? { version, path: inputPath } : null;
}

function fileKeyOf(address: string): string | undefined {
  if (!address.startsWith("file:")) return undefined;
  const parsed = readPlace(address as Place);
  if (parsed?.file) return parsed.file;
  const slash = address.indexOf("/");
  return slash > 5 ? address.slice(0, slash) : address;
}

function collectTargets(value: Json | null | undefined, out: Set<string>): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectTargets(item, out);
    return;
  }
  for (const field of Object.values(value)) {
    if (typeof field === "string" && KEY_PREFIX.test(field)) {
      out.add(field);
      if (field.startsWith("place:")) {
        const parsed = readPlace(field as Place);
        if (parsed?.file) out.add(parsed.file);
      }
    }
  }
}

function isOwnTouched(address: string, ownChanged: ReadonlySet<string>): boolean {
  if (ownChanged.size === 0) return false;
  if (ownChanged.has(address)) return true;
  if (address.startsWith("place:")) {
    const parsed = readPlace(address as Place);
    if (parsed?.file && ownChanged.has(parsed.file)) return true;
  }
  return false;
}

function recordOwnChanges(stepsInput: readonly AgentStepChange[], outcome: AgentChangeOutcome, ownChanged: Set<string>): void {
  for (let i = 0; i < stepsInput.length; i++) {
    if (outcome.steps[i]?.state !== "done") continue;
    collectTargets(stepsInput[i]!.input, ownChanged);
    collectTargets(outcome.steps[i]!.out, ownChanged);
  }
}

/** `leaves`: asked at once before the text goes out, whether it may go as it is. */
interface Question { readonly text: string; readonly shared: boolean; readonly leaves: () => boolean }
type Taken = Parameters<ModelAnswer["take"]>[0];
type Only<T> = () => Promise<T>;
async function only<T>(context: Context, point: Point<Record<never, never>, T>): Promise<Only<T>> {
  const items = watchItems<Item<Record<never, never>, T>>(context.signal, show => context.items(point, show));
  await items.ready;
  return async () => {
    const [one, more] = items.now;
    if (!one || more) throw cannot("unavailable");
    return one.load();
  };
}

export class Program implements Driver {
  readonly #context: Context;
  readonly #person: Speaker;
  readonly #persons = new Set<Speaker>();
  readonly #door: Only<ModelDoor>;
  readonly #answers: Only<Answering>;
  readonly #packer: Only<Packer>;
  #ownItems: readonly Item<Record<never, never>, OwnPi>[] = [];
  readonly #starts = new Map<RunKey, { by: Speaker["by"]; request: Handoff["request"]; begin(): Promise<unknown> }>();
  /** The lines that stood in the discussions when the terms of this ask were looked at. */
  readonly #confirmed = new WeakMap<Ask, { readonly base: string; readonly sources: ReadonlyMap<string, string> }>();
  readonly #there = new WeakMap<Terms, ReadonlySet<Key>>();
  readonly #operations = new Map<string, AnyOperation>();
  readonly #drawn = new WeakSet<Handoff>();
  #classifiers: readonly Item<Record<never, never>, PrivacyClassifier>[] = [];
  #registers: readonly Item<Record<never, never>, FileRegister>[] = [];
  readonly #toldUnkeptSources = new Set<string>();
  #hasTools = false;
  /** The run at work on this device; a part belongs to it and is judged by its guards. */
  #live: Handoff | undefined;
  #last: Promise<void> = Promise.resolve();

  private constructor(context: Context, person: Speaker, door: Only<ModelDoor>, answers: Only<Answering>, packer: Only<Packer>) {
    this.#context = context;
    this.#person = person;
    this.#door = door;
    this.#answers = answers;
    this.#packer = packer;
    context.defer(context.items(ownPi, items => { this.#ownItems = items; }));
    context.defer(context.items(toolStepsPoint, items => { this.#hasTools = items.length > 0; }));
    context.defer(context.modules(parts => {
      this.#operations.clear();
      const sends = new Set(parts.flatMap(({ of }) => (of.gives ?? []).flatMap(gift =>
        gift.to === drivers && "data" in gift ? [(gift.data as DriverData).sends] : [])));
      for (const { of } of parts) {
        for (const op of Object.values(of.operations ?? {})) {
          if (!sends.has(op)) this.#operations.set(op.id, op);
        }
      }
    }));
    context.defer(context.items(privacy, items => { this.#classifiers = items; }));
    context.defer(context.items(fileRegister, items => { this.#registers = items; }));
  }
  static async open(context: Context, person: Speaker): Promise<Program> {
    return new Program(context, person, ...await Promise.all([only(context, modelDoor), only(context, answering), only(context, packer)]));
  }

  /** The agents of this device that may take a part of this ask: only the built-in one, only for the person himself, and only with the model and the effort he confirmed. */
  participants(ask: Ask): ReadonlyMap<string, PartWorker> {
    if (ask.asker !== this.#context.me || ask.to.person !== this.#context.me || ask.to.agent !== BUILT_IN) return new Map();
    return new Map([[BUILT_IN, partWorker(this.#context, {
      door: this.#door,
      terms: () => this.#live?.terms,
      leaves: (part, begin) => this.#partLeaves(part, begin),
      may: part => this.#partMay(part),
    }, ask.wish)]]);
  }

  async #ownPi(): Promise<OwnPi | undefined> {
    const [one, more] = this.#ownItems;
    return one && !more ? one.load() : undefined;
  }

  async terms({ ask }: NewRequest, as: Reader, remote = false): Promise<Terms> {
    const { wish } = ask, door = await this.#door(), may = as.may(sendQuestion);
    if (!may.yes) throw cannot("rule", may.says);
    try {
      const selected = wish.model ? { model: wish.model, level: wish.thinking } : door.chosen();
      const terms = selected && piModelOf(selected.model)
        ? await (async () => {
            const pi = await this.#ownPi();
            if (!pi) throw cannot("unavailable");
            const isRemote = remote || Boolean(ask.wish.at) || Boolean(this.#context.get(requests, ask.request)?.from);
            return pi.terms(ask, { model: selected.model, thinking: wish.model ? wish.thinking : (wish.thinking ?? selected.level) }, isRemote);
          })()
        : await (async () => {
            const { model, level, account, destination, seal } = await door.terms({ model: wish.model ?? undefined, level: wish.thinking ?? undefined }, as.signal);
            return { model, thinking: level, account, destination, seal };
          })();
      const there = new Set<Key>(), reading = await this.#read(as, ask, () => { there.clear(); return line => !!there.add(line); }), isPosted = !askingIn(ask) || reading.said !== null;
      if (isPosted && !isConfirmed(ask, reading)) throw cannot("unavailable", reading.said === null ? NOT_THERE : OTHER_WORDS);
      if (reading.chat) this.#confirmed.set(ask, this.#stamp(reading));
      this.#there.set(terms, there);
      return terms;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (error.detail && typeof error.detail === "object" && "cannot" in error.detail) throw error;
      throw cannot(error.code === "too-long" ? "too-long" : whyOf(error.code) === "limit" ? "limit" : "unavailable", error.says);
    }
  }

  async run(handoff: Handoff): Promise<Why | null> {
    this.#live = handoff;
    try { return await this.#work(handoff); }
    finally { this.#live = undefined; }
  }

  async #work(handoff: Handoff): Promise<Why | null> {
    const { ask, as, signal } = handoff, there = this.#there.get(handoff.terms), newer = new Set<Key>(), ownChanged = new Set<string>();
    const hasTools = this.#hasTools;
    const read = (): Promise<Reading> => this.#read(as, ask, () => { newer.clear(); return line => there?.has(line) || !newer.add(line); }, ownChanged);
    await this.#last;
    signal.throwIfAborted();
    const answers = await this.#answers();
    const remote = !!this.#context.get(requests, handoff.request)?.from;
    let shared = remote || this.#context.workspace.kind === "team" ? new Set<string>() : undefined;
    const turn = turnIn(ask), current = turn && await history(this.#context, as, ask, turn);
    if (turn && !current) return "changed";
    const attached = await pictures(this.#context, handoff.run, current?.files ?? []);
    let draft: Draft | undefined, sources: Source[] = [], earlier = 0, left = 0, privateRead = false, visibleToOthers = false, lastSent: ContextPacket | undefined;
    const rested = new Map<string, Rested>();
    const resumed = ask.about.flatMap(({ on }) => on.to === "item" && on.item.startsWith("request:") ? [on.item as Parameters<typeof readingOf>[0]] : [])[0];
    const prior = resumed ? this.#context.get(readings, readingOf(resumed)) : undefined;
    for (const one of prior?.sources ?? []) {
      if (!rested.has(one.address)) rested.set(one.address, { revision: one.revision, private: one.private, title: one.title });
      if (one.private) { privateRead = true; this.#drawn.add(handoff); }
    }
    const onPrivate = () => {
      privateRead = true;
      this.#drawn.add(handoff);
      if (draft && lastSent) draft.read({ ...lastSent, hasPrivate: true });
    };
    const invoke = hasTools ? (call: ToolInvoke, toolSignal: AbortSignal) => this.#invoke(handoff, current?.chat, ownChanged, rested, onPrivate, call, toolSignal) : undefined;
    const ended = await this.#ask(handoff, attached, hasTools, invoke, async me => {
      const reading = await read();
      const ownEditedTarget = ownChanged.size > 0 && !askingIn(ask) && ask.about.some(({ on }) =>
        (on.to === "file" && ownChanged.has(on.file))
        || (on.to === "item" && ownChanged.has(on.item))
        || (on.to === "place" && isOwnTouched(on.place, ownChanged)));
      if (!isConfirmed(ask, reading) && !ownEditedTarget) return { why: "changed" };
      const { packet, chat } = reading;
      const readingShared = chat ? chat.shared : packet.sources.find(({ why }) => why === "here")?.private === false;
      if (!this.#may(me, handoff, readingShared)) return { why: "rule" };
      if (turn && (!chat || !this.#matchesConfirmed(ask, reading, ownChanged))) return { why: "changed" };
      const sent = sentOf(packet, chat);
      visibleToOthers = this.#sharedAnswer(handoff, readingShared, true);
      const personal = !this.#sharedAnswer(handoff, readingShared) && this.#context.look(as.speaker ?? as).readPrivate() ? this.#context.setting(instructions) : "";
      return {
        text: questionFor(ask, packet, { length: this.#context.setting(answerLength), instructions: personal, propose: this.#context.workspace.kind === "team" }, chat, hasTools),
        shared: readingShared,
        leaves: () => {
          if ((privateRead && visibleToOthers) || !this.#may(me, handoff, readingShared) || !reading.isCurrent()) return false;
          const outgoing = privateRead ? { ...sent, hasPrivate: true } : sent;
          if (!remote && outgoing.hasPrivate) shared = undefined;
          if (shared) for (const source of outgoing.sources) shared.add(source.address);
          sources = outgoing.sources.map(({ address, title, revision, private: hidden }, i) => ({ n: i + 1, title, address, revision, private: hidden, cited: false }));
          left = packet.omitted.length + packet.sources.length - sources.length;
          earlier = chat?.earlier ?? 0;
          lastSent = outgoing;
          if (draft) draft.read(outgoing); else draft = answers.begin(handoff, outgoing);
          return true;
        },
      };
    }, whole => draft?.say(whole.includes("⟦") ? unmarked(whole) : whole));
    const saveSources = async (used: ReadonlySet<number>): Promise<void> => {
      const extra = [...rested].filter(([address, one]) => !sources.some(known => known.address === address) && (!one.private || !visibleToOthers))
        .map(([address, one]) => ({ n: 0, title: one.title, address, revision: one.revision, private: one.private, cited: false }));
      const whole = [...sources, ...extra].map((one, index) => ({ ...one, n: index + 1 }));
      const kept = whole.slice(0, contextLimits.maxSources);
      try {
        await this.#context.work.run({ lane: "now", signal }, me => keepSources(me, {
          request: handoff.request, earlier, left: left + whole.length - kept.length, sources: kept.map(one => ({ ...one, cited: used.has(one.n) })),
        }));
      } catch (error) {
        if (signal.aborted) return;
        this.#report(error);
        this.#tellUnkeptSources(error);
      }
    };
    if ("why" in ended) {
      if (ended.why === "cut" && draft) await saveSources(new Set());
      return ended.why;
    }
    if (!draft) return "no-answer";
    const { words, cited } = cite(ended.text, sources);
    draft.say(words);
    await saveSources(new Set(cited));
    const latest = await read().catch((error: unknown) => { if (!signal.aborted) this.#report(error); });
    handoff.unread(newer.size);
    if (signal.aborted) return "interrupted";
    try { return await draft.finish(shared && sharedAtPublication(ask, shared, latest)); }
    catch (error) {
      if (signal.aborted && error instanceof Refusal && error.code === "not-running") return "interrupted";
      throw error;
    }
  }

  /** Whether the answer of this run may reach others, or was asked by or for someone else. */
  #sharedAnswer({ request, ask, by, as }: Handoff, destinationShared = false, soloAsPrivate = false): boolean {
    if (ask.asker !== this.#context.me || ask.to.person !== this.#context.me || by.person !== this.#context.me) return true;
    const active = this.#context.get(requests, request);
    if (!active || active.from) return true;
    const speaker = as.speaker ?? as;
    if (this.#context.signal.aborted || speaker.signal.aborted) return true;
    const reader = this.#context.look(speaker);
    if (reader.by.person !== this.#context.me) return true;
    if (soloAsPrivate && this.#context.workspace.kind === "solo") return false;
    if (destinationShared) return true;
    const turn = turnIn(ask);
    if (turn) {
      const row = this.#context.get(turns, turn);
      if (!row?.$.private || !row.chat || !this.#context.get(chats, row.chat)?.$.private) return true;
    }
    return reader.sharedAnswer;
  }

  /** Whether the person and the agent of the run at work may still send this part at this moment. */
  async #partMay(part: PartWork): Promise<boolean> {
    const handoff = this.#live, run = `run:${digest(part.request)}` as RunKey, input = { request: part.request, run }, me = this.#person;
    if (!handoff || part.root !== handoff.request || part.signal.aborted) return false;
    if (this.#drawn.has(handoff) && this.#sharedAnswer(handoff, part.place.shared, true)) return false;
    try {
      const check = this.#sharedAnswer(handoff, part.place.shared, true) ? undefined : "permission";
      return this.#may(me, handoff, part.place.shared)
        && me.may(sendQuestion, input).yes
        && handoff.as.may(sendQuestion, input, check).yes;
    } catch { return false; }
  }

  #livePerson(): Speaker | undefined {
    for (const speaker of this.#persons) {
      if (speaker.signal.aborted || speaker.via !== "automatic" || speaker.by.agent) { this.#persons.delete(speaker); continue; }
      return speaker;
    }
    return undefined;
  }

  /** The way out for a part: the guards of the run it belongs to, then the reach that carries it to the model, once. */
  async #partLeaves(part: PartWork, begin: () => Promise<unknown>): Promise<void> {
    const handoff = this.#live, run = `run:${digest(part.request)}` as RunKey;
    if (!handoff || part.root !== handoff.request || (this.#drawn.has(handoff) && this.#sharedAnswer(handoff, part.place.shared, true))) throw cannot("rule");
    const until = this.#context.now() + PERSON_WAIT;
    let last: unknown;
    for (;;) {
      if (part.signal.aborted || this.#context.signal.aborted) throw new Refusal("cancelled", "the job was stopped");
      const from = this.#livePerson();
      try {
        const left = await this.#context.work.run({ lane: "now", signal: part.signal, ...(from && { from }) }, async me => {
          if (me.via !== "automatic" || me.by.agent) return false;
          this.#persons.add(me);
          try {
            if (!this.#may(me, handoff, part.place.shared)) throw cannot("rule");
            this.#starts.set(run, { by: me.by, request: part.request, begin });
            try { await me.call(sendQuestion, { request: part.request, run }, { key: run, signal: part.signal }); }
            finally { this.#starts.delete(run); }
            return true;
          } finally { this.#persons.delete(me); }
        });
        if (left) return;
      } catch (error) {
        if (part.signal.aborted) throw error;
        if (!(error instanceof Refusal) || error.code !== "busy") throw error;
        last = error;
      }
      if (part.signal.aborted || this.#context.signal.aborted) throw new Refusal("cancelled", "the job was stopped");
      if (this.#context.now() >= until) { if (last) throw last; throw cannot("rule"); }
      await new Promise<void>(resolve => this.#context.work.after(PERSON_PAUSE, `person:${part.request}`, () => resolve(), this.#context.own));
    }
  }

  async sendQuestion({ run, request }: Of<typeof sendQuestion.input>, from: Speaker): Promise<void> {
    const start = this.#starts.get(run);
    if (!start || start.by !== from.by || start.request !== request) throw cannot("over");
    this.#starts.delete(run);
    this.#persons.add(from);
    try { await start.begin(); }
    finally { this.#persons.delete(from); }
  }

  /** Whether the person and his agent may both send it at this moment, and nobody has stopped it. */
  #may(me: Speaker, handoff: Handoff, shared = false): boolean {
    const { request, run, as } = handoff;
    if (this.#context.get(requests, request)?.state !== "working") return false;
    if (this.#drawn.has(handoff) && this.#sharedAnswer(handoff, shared, true)) return false;
    const check = this.#sharedAnswer(handoff, shared, true) ? undefined : "permission";
    return me.may(sendQuestion, { request, run }).yes && as.may(sendQuestion, { request, run }, check).yes;
  }

  #stamp({ packet, chat }: Reading): { readonly base: string; readonly sources: ReadonlyMap<string, string> } {
    return {
      base: JSON.stringify([chat?.files, chat?.prefix]),
      sources: new Map(packet.sources.map(s => [s.address, JSON.stringify([s.revision, s.private])])),
    };
  }

  #matchesConfirmed(ask: Ask, reading: Reading, ownChanged: ReadonlySet<string>): boolean {
    const expected = this.#confirmed.get(ask);
    if (!expected) return false;
    const current = this.#stamp(reading);
    if (current.base !== expected.base || current.sources.size !== expected.sources.size) return false;
    for (const [address, rev] of expected.sources) {
      if (isOwnTouched(address, ownChanged)) continue;
      if (current.sources.get(address) !== rev) return false;
    }
    return true;
  }

  async #hidden(address: string, path: string | undefined, rowPrivate: boolean): Promise<boolean> {
    if (rowPrivate || !path) return true;
    const teamNote = this.#context.workspace.kind === "team", keyed = address.startsWith("file:");
    const registerItem = this.#registers[0];
    const register = registerItem ? registerItem.code ?? await registerItem.load().catch(() => undefined) : undefined;
    if (!keyed && register?.privacy(path, this.#context) !== "shared") return true;
    for (const item of this.#classifiers) {
      if (!item.code) {
        try { await item.load(); } catch { return true; }
      }
      let visibility: Visibility;
      try { visibility = await (item.code?.classify(address as Key, path) ?? "private"); } catch { return true; }
      if (visibility === "private") return true;
      if (keyed ? visibility !== "shared" : (teamNote && item.id !== "document.privacy" && visibility === "unknown")) return true;
    }
    return false;
  }

  /** Keeps the note text that a successful `read` returned, with its version and what the register knows of it. */
  async #rests(input: Json, out: unknown, into: Map<string, Rested>, onPrivate: () => void): Promise<void> {
    const found = noteRead(input, out);
    if (!found) return;
    const rows = [...this.#context.all(registeredFiles)];
    const norm = (one: string) => one.normalize("NFC");
    const askedFile = found.file ? fileKeyOf(found.file) : undefined;
    const askedPath = found.path ? notePath(found.path) : undefined;
    const match = (list: typeof rows) => askedFile
      ? list.find(one => one.file === askedFile)
      : askedPath ? list.find(one => norm(one.path) === norm(askedPath)) ?? list.find(one => one.path.toLowerCase() === askedPath.toLowerCase()) : undefined;
    const row = match(rows.filter(one => !one.gone)) ?? match(rows);
    const address = row?.file ?? askedFile ?? askedPath;
    if (!address) return;
    const path = row?.path ?? (address.startsWith("file:") ? undefined : address);
    const hidden = await this.#hidden(address, path, row?.$.private === true);
    into.set(address, { revision: found.version, private: hidden, title: path ? noteTitle(path) : "" });
    if (hidden) onPrivate();
  }

  async #invoke(handoff: Handoff, chatId: string | undefined, ownChanged: Set<string>, rested: Map<string, Rested>, onPrivate: () => void, call: ToolInvoke, toolSignal: AbortSignal): Promise<{ readonly text: string; readonly isError: boolean }> {
    const signal = AbortSignal.any([handoff.signal, toolSignal]);
    try {
      switch (call.operation) {
        case "help": {
          const parsed = toolDefs.help.input.check(call.input, "input");
          const { out } = await handoff.as.call(getHelp, parsed, { signal });
          const text = out.parts > 1 ? `${out.text}\n\n[Part ${parsed.part ?? 1}/${out.parts}]` : out.text;
          return { text, isError: false };
        }
        case "read": {
          const parsed = toolDefs.read.input.check(call.input, "input");
          const op = this.#operations.get(parsed.operation);
          if (!op || op.agent === "never" || !isSideEffectFreeRead(op)) {
            return { text: JSON.stringify({ error: "not-allowed", message: "Operation is not a readable agent operation." }), isError: true };
          }
          const { out } = await handoff.as.call(op, parsed.input, { signal });
          await this.#rests(parsed.input, out, rested, onPrivate);
          return { text: JSON.stringify(out ?? null), isError: false };
        }
        case "change": {
          const parsed = toolDefs.change.input.check(call.input, "input");
          const outcome = await handoff.change({
            key: `change:${handoff.run}/${call.taskId}`,
            steps: parsed.steps,
            ...(parsed.why !== undefined && { why: parsed.why }),
            ...(chatId !== undefined && { conversation: chatId }),
          });
          recordOwnChanges(parsed.steps, outcome, ownChanged);
          return { text: JSON.stringify(outcome), isError: outcome.state === "failed" || outcome.state === "declined" };
        }
        case "swarm": {
          const target = typeof call.input["agent"] === "string" ? call.input["agent"].trim() : "";
          if (piModelOf(handoff.terms.model) && (!target || target === BUILT_IN || target === "pi")) {
            return { text: JSON.stringify({ error: SWARM_NEEDS_API.code, message: SWARM_NEEDS_API.says.en }), isError: true };
          }
          return startPart(handoff.crew, call.input);
        }
        case "ask": {
          const raw = call.input;
          const question = typeof raw["question"] === "string" ? raw["question"].trim() : "";
          const defaultAnswer = typeof raw["defaultAnswer"] === "string" ? raw["defaultAnswer"].trim() : "";
          const rawOptions = raw["options"];
          const options = Array.isArray(rawOptions) ? rawOptions.filter((one): one is string => typeof one === "string") : undefined;
          if (!question || !defaultAnswer) {
            return { text: JSON.stringify({ error: "invalid", message: "Both question and defaultAnswer are required." }), isError: true };
          }
          const reply = await handoff.askBack({ question, defaultAnswer, ...(options && { options }) });
          return { text: JSON.stringify(reply), isError: false };
        }
        default:
          return { text: JSON.stringify({ error: "unknown-tool", message: `Unknown tool: ${call.operation}` }), isError: true };
      }
    } catch (error) {
      if (error instanceof Refusal) {
        return { text: JSON.stringify({ error: error.code, message: error.says.en }), isError: true };
      }
      throw error;
    }
  }

  async #read(as: Reader, ask: Ask, takes: () => (line: Key) => boolean, ownChanged: ReadonlySet<string> = new Set()): Promise<Reading> {
    const turn = turnIn(ask), chat = turn && await history(this.#context, as, ask, turn);
    if (turn && isTeamTurn(turn)) {
      if (ask.words.length > MOST_READ) throw cannot("too-long");
      const packet = { request: ask.request, words: ask.words, limit: MOST_READ, used: ask.words.length, sources: [], omitted: [], hasPrivate: false };
      return { packet, said: chat ? ask.words : null, chat, isCurrent: () => !!chat?.current() };
    }
    const reading = await readQuestion(await this.#packer(), as, ask, MOST_READ, takes), { packet } = reading;
    if (!chat) return reading;
    const omitted = packet.omitted.filter(one => one.address !== turn && one.address !== chat.from);
    if (packet.sources.some(one => one.changed && !isOwnTouched(one.address, ownChanged))
      || omitted.some(one => ["changed", "gone", "not-allowed", "not-here"].includes(one.why) && !isOwnTouched(one.address, ownChanged))) {
      throw cannot("unavailable", NOT_THERE);
    }
    return { packet: { ...packet, omitted }, said: ask.words, chat, isCurrent: phase => chat.current() && reading.isCurrent(phase) };
  }

  /** `question` is asked for the size of a request, and once more when the door has nothing left to wait for. */
  async #ask(handoff: Handoff, attached: readonly Attached[], hasTools: boolean, invoke: Errand["invoke"], question: (me: Speaker) => Promise<Question | { readonly why: Why }>, say: (whole: string) => void): Promise<Ended> {
    const { request, run, terms: { seal, model, thinking }, ask: { digest: revision }, signal } = handoff, { work } = this.#context;
    const compose = () => work.run({ lane: "now", signal }, question).catch((error: unknown) => {
      if (!(error instanceof Refusal)) this.#report(error);
      return { why: error instanceof Refusal ? "changed" : "unavailable" } as const;
    });
    if (piModelOf(model)) {
      const pi = await this.#ownPi();
      if (!pi) return { why: "unavailable" };
      const first = await compose();
      if ("why" in first) return first;
      let calls = 0;
      const offered = handoff.crew ? [...MODEL_TOOLS, SWARM_TOOL] : MODEL_TOOLS;
      const tools: PiTools | null = hasTools && invoke ? {
        offered,
        invoke: async (call, toolSignal) => {
          const taskId = ++calls;
          const result = await invoke({ operation: call.name, input: call.input, exchangeId: `pi:${taskId}`, taskId }, toolSignal);
          const allowed = await work.run({ lane: "now", signal }, me => this.#may(me, handoff, first.shared)).catch(() => false);
          if (!allowed) return { why: "rule" };
          const check = await compose();
          if ("why" in check) return check;
          if (!check.leaves()) return { why: "changed" };
          return { text: truncateToolOutput(result.text), isError: result.isError };
        },
      } : null;
      return pi.answer({
        handoff,
        says: PI_SYSTEM,
        tools,
        ...attached.length && { pictures: attached.length },
        may: me => this.#may(me, handoff, first.shared) && me.may(askProgram, { request, run }).yes,
        question: async () => {
          const next = await compose();
          if ("why" in next) return next;
          if (!next.leaves()) return { why: "changed" };
          return {
            text: next.text,
            ...attached.length && { pictures: attached.map(({ data, mimeType }) => ({ data, mimeType })) },
          };
        },
        say,
      });
    }
    let now: Talk | undefined, leaving = "";
    const door = await this.#door();
    const answer = await door.open({ request, seal, signal, model, pictures: attached.length, level: thinking ?? undefined, reply: message => now?.reply(message) }).catch((error: unknown) => {
      if (error instanceof Refusal && !signal.aborted) return whyOf(error.code);
      throw error;
    });
    if (typeof answer === "string") return { why: answer };
    const send = async (event: Extract<Taken, { kind: "send" }>): Promise<void> => {
      leaving = event.exchangeId;
      const first = await compose();
      if ("why" in first) return now?.stop(first.why);
      if (leaving !== event.exchangeId) return;
      answer.take({ ...event, bytes: withQuestion(event, run, first.text, attached).bytes + ROOM }, async () => {
        const next = await compose();
        if ("why" in next) { now?.stop(next.why); throw cannot("over"); }
        return () => next.leaves() ? withQuestion(event, run, next.text, attached).body : null;
      });
    };
    const take = (event: Taken): void => {
      if (event.kind === "send") return void send(event).catch(error => {
        now?.stop("unavailable");
        if (!signal.aborted) this.#report(error);
      });
      if (event.kind === "abort") leaving = "";
      answer.take(event);
    };
    const stopped = AbortSignal.any([signal]);
    stopped.onabort = () => now?.stop();
    try {
      signal.throwIfAborted();
      const begins = await work.run({ lane: "now", signal }, async me => {
        if (!this.#may(me, handoff)) return false;
        this.#starts.set(run, { by: me.by, request, begin: () => {
          now = this.#talk({ call: { callId: run, revision, model, text: run, route: answer.route, ...(hasTools ? { tools: handoff.crew ? [...MODEL_TOOLS, SWARM_TOOL] : MODEL_TOOLS } : { answerOnly: true }), pictures: attached.map(({ name, mimeType }) => ({ name, mimeType })) }, take, ...(invoke && { invoke }), say });
          return now.begun;
        } });
        await me.call(sendQuestion, { request, run }, { key: run, signal });
        return true;
      });
      return begins ? await now!.ended : { why: "rule" };
    } finally {
      this.#starts.delete(run);
      answer.close().catch(error => this.#report(error));
    }
  }

  #talk(errand: Omit<Errand, "open">): Talk {
    const { device, workspace, work } = this.#context, over = new AbortController();
    const channel = this.#context.use(workers).start("alphaino", over.signal);
    const now = talk(channel, { ...errand, open: { kind: "open", vaultId: JSON.stringify([device, workspace.name]), agentId: BUILT_IN } });
    this.#last = now.ended.then(() => {
      work.after(PATIENCE, "close", () => over.abort());
      return now.closed;
    }).catch(error => this.#report(error)).finally(() => { work.forget("close"); over.abort(); });
    return now;
  }
  #tellUnkeptSources(error: unknown): void {
    const code = error instanceof Refusal ? error.code : "failed";
    if (this.#toldUnkeptSources.has(code) || !this.#context.has(screens)) return;
    const here = this.#context.use(screens).here;
    if (!here?.host?.life || typeof here.win?.peek !== "function") return;
    this.#toldUnkeptSources.add(code);
    const text: Words = error instanceof Refusal
      ? [`未能记下回答的依据。${error.says.zh}`, `Could not keep the sources for this answer. ${error.says.en}`]
      : ["未能记下回答的依据。", "Could not keep the sources for this answer."];
    toast(here, { key: "alphaino.sources-unkept", tone: "warn", text });
  }
  #report(error: unknown): void { if (!this.#context.signal.aborted) this.#context.work.once("failed", "now", () => { throw codeOnly(error); }); }
}
