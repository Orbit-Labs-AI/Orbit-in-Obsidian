import { whyNot } from "../../contracts/agent.ts";
import { commentOf, type CommentKey } from "../../contracts/comment.ts";
import type { FileKey } from "../../contracts/document.ts";
import type { NotePaneId, NotePanelHost, NotePanelSpec, NotePanelsCode, NotePickAction, NotePickQuery, NotePickRun, PickedItem, PicksUpdate, TriggerCode } from "../../contracts/editor.ts";
import { aboutOf, addressKey, canonical, choiceOf, namesOf, noWish, recipients, requestKey, type Asker, type Choice, type Handle, type Recipient, type RequestKey, type Send, type Stopped, type TermsShown } from "../../contracts/mention.ts";
import { Refusal, type Gesture, type Name } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, placeOf, spanOf, spotOf, type FileKey as PlaceFile, type Place } from "../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { AlertBar, asWritten, Button, h, mount, Native, sentence, state, type Child, type Host, type Life, type Words } from "../../ui/index.ts";
import type { AllLeft } from "./left.ts";
import type { NoteCalls } from "./note-calls.ts";
import type { Going, LineAct } from "./strip.ts";
import { words } from "./words.ts";

const RESTS = 250, SAID = 120;
const HERE = "" as PlaceFile;

export interface Ground {
  readonly calls?: NoteCalls;
  readonly host: Host;
  readonly me: string;
  readonly signal: AbortSignal;
  now(): number;
  after(ms: number, key: string, run: () => void): void;
  forget(key: string): void;
  report(error: unknown): void;
  press(event: Event): Gesture | undefined;
  fileOf(path: string): Promise<FileKey>;
  read(path: string, at: Place): Promise<{ readonly version: string; readonly text: string }>;
  left(note: string, show: (left: AllLeft, back: ReadonlySet<RequestKey>) => void): () => void;
  putAway(request: RequestKey): Promise<void>;
  draw(request: RequestKey, el: HTMLElement, life: Life, hide: () => void, beside: boolean, again?: { readonly ready: () => boolean; run(event: Event): void }): void;
  lines(going: readonly Going[], change: (id: string, value: string) => void, how: { readonly label: Words; readonly leads: true; readonly act?: LineAct | undefined }): Child;
  /** Whether an answer from it still needs something that the person can supply, and the way there. */
  lacks(one: Going): boolean;
  setUp(): void;
  look(going: readonly Going[]): void;
}
/** `tree` is the note as it was last looked at, `at` the place in it where a question went that is still open, and `lined` the names in its boxes, each with the choice that stands there. */
interface Pane { pane: NotePaneId; lined: ReadonlySet<string>; note: string; picks: readonly PickedItem[]; text: (() => string) | null; refresh: () => void; panels: NotePanelHost | null; tree: MarkdownTree | null; at: number; left: AllLeft }
const CLOSED = { picks: [], text: null, refresh: (): void => undefined, tree: null, at: 0, lined: new Set<string>() } as const satisfies Partial<Pane>;
const NONE: AllLeft = new Map();
const lineOf = (id: string, choice: Choice): string => `${id} ${canonical(choice)}`;
const timerOf = (pane: NotePaneId): string => `note:${pane}`, firstOf = (pane: NotePaneId): string => `note:${pane}:new`;

/** Where a place of the old text is in the new one, as if one stretch had changed; within that stretch, at its start. */
function carried(was: string, now: string, at: number): number {
  let head = 0, tail = 0;
  while (head < at && was[head] === now[head]) head++;
  if (head === at) return at;
  while (tail < was.length - at && tail < now.length - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return tail === was.length - at ? now.length - tail : head;
}
const inShort = (text: string): string => { const line = text.replace(/\s+/g, " ").trim(); return line.length > SAID ? `${line.slice(0, SAID)}…` : line; };

function agentKey({ value }: PickedItem): string { const target = choiceOf(value)?.target; return target?.to === "agent" ? addressKey(target) : ""; }

export function seatOf(tree: MarkdownTree, block: Block): Block {
  let seat = block;
  for (let up: Block | null = block; up; up = tree.locate(up).parent) {
    if (up.kind === "table") return up;
    if (!isUnit(tree, seat)) seat = up;
  }
  return seat;
}

/** The same occurrence of the words in the block as it stands alone, without the marks of a list or a callout around it. */
function inWords(tree: MarkdownTree, block: Block, said: string, pick: PickedItem): PickedItem {
  let at = -1;
  for (let from = tree.locate(block).from; from <= pick.from && from >= 0; from = tree.text.indexOf(pick.text, from) + 1 || -1) {
    if (tree.text.indexOf(pick.text, from) > pick.from || tree.text.indexOf(pick.text, from) < 0) break;
    at = said.indexOf(pick.text, at + 1);
  }
  return { ...pick, from: at, to: at + pick.text.length };
}

/** Agents' names in open notes that wait until their author asks. Nothing of it is written down, and nothing here starts by itself. */
export class Waiting {
  readonly #ground: Ground;
  readonly #panes = new Map<NotePaneId, Pane>();
  readonly #stands = new Map<string, boolean>();
  readonly #taken = new Set<string>();
  readonly #values = new Map<string, string>();
  readonly #said = new Map<string, { readonly says: Name; readonly retry?: boolean }>();
  readonly #asked = new Map<string, RequestKey>();
  readonly #comments = new Map<RequestKey, CommentKey>();
  readonly #leaving = new Set<RequestKey>();
  /** What the person put away, and whether it was still at work then: an answer that finds no place shows up again. */
  readonly #hidden = new Map<RequestKey, boolean>();
  readonly #drawn = state(0);
  #asker: Asker | undefined;
  constructor(ground: Ground) { this.#ground = ground; }
  by(asker: Asker): void { this.#asker = asker; }
  again(): void { for (const { refresh } of this.#panes.values()) refresh(); }

  readonly code: Required<Pick<TriggerCode, "onPicks" | "waiting" | "act">> = {
    onPicks: update => { this.#safely(() => this.#heard(update)); },
    waiting: query => this.#safely(() => this.#shown(query)) ?? null,
    act: run => this.#act(run),
  };
  readonly panels: NotePanelsCode = {
    watch: host => {
      const id = host.pane, one = this.#paneOf({ pane: id, note: host.note });
      Object.assign(one, { panels: host, lined: CLOSED.lined, ...(host.text ? { text: host.text } : {}) });
      const stop = this.#ground.left(host.note, (left, back) => { one.left = left; this.#giveBack(one, back); this.#later(id, one); });
      return () => {
        stop();
        Object.assign(one, { panels: null, left: NONE });
        this.#release(id, one);
      };
    },
  };

  #safely<T>(work: () => T): T | undefined { try { return work(); } catch (error) { this.#ground.report(error); return undefined; } }
  #paneOf({ pane, note }: { readonly pane: NotePaneId; readonly note: string }): Pane {
    let one = this.#panes.get(pane);
    if (!one) this.#panes.set(pane, one = { ...CLOSED, pane, note, panels: null, left: NONE });
    one.note = note;
    return one;
  }
  /** Without a box and without names the pane is over; what a name needs on its return is kept by its own id. */
  #release(pane: NotePaneId, one: Pane): void {
    if (one.panels || one.picks.length) return;
    for (const timer of [timerOf(pane), firstOf(pane)]) this.#ground.forget(timer);
    this.#panes.delete(pane);
  }
  #heard({ pane, note, picks, why, refresh }: PicksUpdate): void {
    if (why === "closed") {
      const one = this.#panes.get(pane);
      if (!one) return;
      for (const { id } of one.picks) this.#stands.delete(id);
      Object.assign(one, CLOSED);
      this.#release(pane, one);
      return this.#laterOn(note);
    }
    const one = this.#paneOf({ pane, note }), lost = one.picks.findLast(({ id }) => this.#asked.has(id) && !picks.some(pick => pick.id === id));
    if (lost) one.at = lost.from;
    Object.assign(one, { picks, refresh });
    this.#laterOn(note);
  }
  #shown({ pane, note, pick, text }: NotePickQuery): NotePickAction | null {
    const choice = choiceOf(pick.value);
    if (choice?.target.to !== "agent" || !choice.ask || this.#taken.has(pick.id)) return null;
    const one = this.#paneOf({ pane, note });
    one.text = text;
    if (!one.picks.some(({ id }) => id === pick.id)) one.picks = [...one.picks, pick];
    if (this.#stands.has(pick.id)) this.#later(pane, one);
    else {
      this.#stands.set(pick.id, this.#asks(pick, parse(text())));
      this.#ground.after(0, firstOf(pane), () => this.#look(one));
    }
    return this.#waits(pick) ? { label: "" } : null;
  }

  #now(pick: PickedItem): PickedItem { return { ...pick, value: this.#values.get(pick.id) ?? pick.value }; }
  #asks(pick: PickedItem, tree: MarkdownTree): boolean { return recipients([this.#now(pick)], tree, null, []).to.length > 0; }
  #waits({ id }: PickedItem): boolean { return !this.#taken.has(id) && this.#stands.get(id) === true; }

  #later(pane: NotePaneId, one: Pane): void { this.#ground.after(RESTS, timerOf(pane), () => this.#look(one)); }
  #on(note: string): readonly (readonly [NotePaneId, Pane])[] { return [...this.#panes].filter(([, one]) => one.note === note); }
  #laterOn(note: string): void { for (const [pane, one] of this.#on(note)) this.#later(pane, one); }
  #look(one: Pane): void {
    const readText = one.text ?? one.panels?.text ?? null;
    const tree = readText && (one.picks.length || one.left.size) ? parse(readText()) : null;
    if (one.tree && tree) one.at = carried(one.tree.text, tree.text, one.at);
    one.tree = tree;
    if (!tree) return this.#draw(one);
    let isNew = false;
    for (const pick of one.picks) {
      const stands = this.#asks(pick, tree);
      isNew ||= stands !== this.#stands.get(pick.id);
      this.#stands.set(pick.id, stands);
    }
    if (isNew) one.refresh();
    this.#draw(one);
  }

  /** The request that a name shows: not while it is still leaving, and not once it was put away. */
  #requestOf({ left }: Pane, { id }: PickedItem): RequestKey | null {
    const request = this.#asked.get(id);
    return request && !this.#leaving.has(request) && !this.#isHidden(left, request) ? request : null;
  }
  #isHidden(left: AllLeft, request: RequestKey): boolean {
    const wasActive = this.#hidden.get(request);
    return wasActive !== undefined && !(wasActive && left.get(request)?.isActive === false);
  }
  #hide(one: Pane, request: RequestKey): void {
    const left = one.left.get(request);
    this.#hidden.set(request, left?.isActive ?? false);
    if (left && !left.isActive) this.#ground.putAway(request).catch(error => this.#ground.report(error));
    for (const [, pane] of this.#on(one.note)) this.#look(pane);
  }

  /** A question of which nothing is left waits again, as if it had never been asked. */
  #giveBack(one: Pane, back: ReadonlySet<RequestKey>): void {
    const given = one.picks.filter(({ id }) => { const request = this.#asked.get(id); return request !== undefined && back.has(request) && !this.#leaving.has(request); });
    for (const { id } of given) { this.#asked.delete(id); this.#taken.delete(id); }
    if (given.length) for (const [, { refresh }] of this.#on(one.note)) refresh();
  }

  #retryablePick(one: Pane, pick: PickedItem): RequestKey | null {
    if (!this.#taken.has(pick.id) || this.#stands.get(pick.id) !== true) return null;
    const request = this.#requestOf(one, pick);
    return request && one.left.get(request)?.failed ? request : null;
  }
  #ready(one: Pane, pick: PickedItem): boolean { return this.#waits(pick) || this.#retryablePick(one, pick) !== null; }
  #retryableRequest(one: Pane, request: RequestKey): boolean {
    return one.picks.some(pick => this.#retryablePick(one, pick) === request && [...one.lined].some(entry => entry.startsWith(`${pick.id} `)));
  }
  async #askAgain(one: Pane, request: RequestKey, event: Event): Promise<void> {
    if ((event as UIEvent).detail > 1) return;
    const pick = one.picks.find(p => this.#retryablePick(one, p) === request);
    if (pick) await this.#press(one, pick, event);
  }
  async #press(one: Pane, pick: PickedItem, event: Event): Promise<void> {
    if (one.text) await this.#act({
      pane: one.pane, note: one.note, at: one.picks.find(({ id }) => id === pick.id)?.from ?? pick.from, text: one.text, event,
      paragraph: { from: 0, to: 0, text: "" }, picks: one.picks, how: "button", refresh: one.refresh,
    });
  }

  #draw(one: Pane): void {
    const { panels, tree, left } = one;
    if (!panels) { this.#drawn.value += 1; return; }
    const lined = new Set<string>();
    const shown = one.picks.filter(pick => this.#said.has(pick.id) || this.#requestOf(one, pick) || this.#waits(pick));
    const below = [...Map.groupBy(shown, pick => tree?.blockAt(pick.from)).values()].map((picks): NotePanelSpec => {
      const [{ id, to }] = picks as [PickedItem, ...PickedItem[]], ids = new Set(picks.map(({ id }) => id));
      const going = tree ? this.#going(one, picks, tree) : [];
      this.#ground.look(going);
      for (const { choice, picks } of going) for (const { id, value } of picks) {
        lined.add(lineOf(id, choice));
        if (lineOf(id, choiceOf(value)!) !== lineOf(id, choice)) this.#values.set(id, JSON.stringify(choice));
      }
      const asked = picks.flatMap(pick => this.#requestOf(one, pick) ?? []), beside = asked.length > 0 && !asked.some(request => left.has(request)) && !picks.some(pick => this.#said.has(pick.id) || this.#waits(pick));
      return { id, pickId: id, at: to, key: [...ids].join("+"), ...beside && { beside }, render: this.#box(() => this.#lines(one, one.picks.filter(pick => ids.has(pick.id)), beside)) };
    });
    const standing = new Set(this.#on(one.note).flatMap(([, { picks }]) => picks.flatMap(({ id }) => this.#asked.get(id) ?? [])));
    const lost = [...left.keys()].filter(request => !standing.has(request) && !this.#leaving.has(request) && !this.#isHidden(left, request));
    const proven = new Map<number, RequestKey[]>(), fallback: RequestKey[] = [];
    for (const request of lost) {
      const place = left.get(request)?.place ?? null;
      const found = tree && place ? find(tree, place) : null;
      if (found && (found.state === "same" || (found.state === "changed" && found.by === "id"))) {
        const at = tree!.text.slice(0, spanOf(tree!, found.at).to).trimEnd().length;
        const group = proven.get(at) ?? [];
        group.push(request);
        proven.set(at, group);
      } else {
        fallback.push(request);
      }
    }
    for (const [at, group] of proven) below.push({
      id: `kept:${group.join("+")}`, at, key: group.join(" "),
      render: this.#box(() => group.map(request => this.#request(one, request))),
    });
    if (fallback.length) below.push({
      id: "left", at: tree ? tree.text.slice(0, one.at).trimEnd().length : 0, key: fallback.join(" "),
      render: this.#box(() => fallback.map(request => {
        const passage = one.left.get(request)?.passage;
        return [!!passage && sentence(words.passage, { passage: asWritten(inShort(passage)) }, "side"), this.#request(one, request)];
      })),
    });
    one.lined = lined;
    this.#drawn.value += 1;
    panels.set(below);
  }
  #box(lines: () => Child): NotePanelSpec["render"] {
    return el => {
      const box = mount(this.#ground.host, el, () => { void this.#drawn.value; return lines(); });
      return () => box.end();
    };
  }
  #request(one: Pane, request: RequestKey, retryable = false, beside = false): Child {
    const comment = this.#comments.get(request);
    if (comment) return h(Button, { key: comment, label: words.askedByComment, onPress: () => this.#ground.calls!.open(comment) });
    const again = retryable ? { ready: () => { void this.#drawn.value; return this.#retryableRequest(one, request); }, run: (event: Event) => { void this.#askAgain(one, request, event); } } : undefined;
    return h(Native, { key: request, mount: (el: HTMLElement, life: Life) => this.#ground.draw(request, el, life, () => this.#hide(one, request), beside, again) });
  }
  /** Built like the line above Send: one agent has one wish, and all of its names carry it. */
  #going(one: Pane, picks: readonly PickedItem[], tree: MarkdownTree): readonly Going[] {
    return this.#resolve(picks.filter(pick => this.#ready(one, pick)), tree).going;
  }

  #resolve(picks: readonly PickedItem[], tree: MarkdownTree) {
    const waits = picks.map(pick => this.#now(pick)), { to } = recipients(waits, tree, null, []);
    const going = to.map(({ agent, wish }): Going => {
      const target = { to: "agent" as const, ...agent }, key = addressKey(target);
      return { agent: target, how: "asked", choice: { target, wish: wish ?? noWish, ask: true }, picks: waits.filter(pick => agentKey(pick) === key) };
    });
    return { going, to };
  }
  #lines(one: Pane, picks: readonly PickedItem[], beside: boolean): Child {
    const saidPick = picks.find(({ id }) => this.#said.has(id)), said = saidPick ? this.#said.get(saidPick.id) : undefined, asked = new Set(picks.flatMap(pick => this.#requestOf(one, pick) ?? []));
    const waits = picks.find(pick => this.#waits(pick)), act = waits && { label: said?.retry ? words.tryAgain : words.askHere, onPress: ({ event }: { readonly event: Event }) => this.#press(one, waits, event) };
    const going = one.tree ? this.#going(one, picks, one.tree) : [];
    const remote = going.find(row => row.choice.wish.at);
    const blocked = remote && this.#ground.calls?.blocked(one.note, remote.agent);
    return [
      ...[...new Map([...asked].map(request => [this.#comments.get(request) ?? request, request])).values()].map(request => this.#request(one, request, true, beside)),
      said && h(AlertBar, { key: "said", tone: "warn", text: [said.says.zh, said.says.en] }),
      blocked || one.tree && this.#ground.lines(going, (id, value) => { this.#values.set(id, value); void Promise.resolve().then(() => this.#look(one)); }, { label: words.asked, leads: true, act }),
    ];
  }

  async #act({ pane, note, at, text, event }: NotePickRun): Promise<void> {
    const press = this.#ground.press(event), one = this.#panes.get(pane), tree = parse(text());
    if (!one) return;
    one.text = text;
    const block = [at, at - 1].map(at => at < 0 ? null : tree.blockAt(at)).find(block => block && one.picks.some(pick => tree.blockAt(pick.from) === block));
    if (!block) return;
    const inside = one.picks.filter(pick => tree.blockAt(pick.from) === block), picks = inside.filter(pick => (!this.#taken.has(pick.id) || this.#retryablePick(one, pick) !== null) && this.#asks(pick, tree));
    if (!picks.length) return this.#look(one);
    if (!press) {
      for (const { id } of picks) this.#said.set(id, { says: whyNot("unavailable") });
      return this.#look(one);
    }
    const { going, to } = this.#resolve(picks, tree);
    if (to.some(who => who.wish?.at) && !this.#ground.calls?.shared(note)) return this.#look(one);
    if (going.length && going.every(one => this.#ground.lacks(one))) return this.#ground.setUp();
    if (!one.panels || !going.length || going.some(({ choice, picks }) => picks.some(({ id }) => !one.lined.has(lineOf(id, choice))))) {
      for (const { id } of picks) this.#said.set(id, { says: whyNot("terms") });
      return this.#look(one);
    }
    const previous = new Set(picks.flatMap(pick => { const had = this.#retryablePick(one, pick); return had ? [had] : []; }));
    const terms: TermsShown = this.#asker?.terms() ?? new Map(), key = `note:${crypto.randomUUID()}`, requests = new Map(going.map(({ agent }) => [addressKey(agent), requestKey(key, agent)]));
    for (const old of previous) this.#leaving.add(old);
    for (const pick of picks) { this.#taken.add(pick.id); this.#said.delete(pick.id); this.#asked.set(pick.id, requests.get(agentKey(pick))!); }
    for (const request of requests.values()) this.#leaving.add(request);
    one.refresh();
    this.#look(one);
    const open = await this.#ask({ key, note, tree, block, inside: inside.map(pick => this.#now(pick)), to, press, terms });
    for (const pick of picks) {
      const no = open.get(agentKey(pick)) ?? open.get("");
      if (!no) continue;
      this.#asked.delete(pick.id);
      this.#said.set(pick.id, { says: no.says, ...(no.retry ? { retry: true } : {}) });
      if (no.isSure) this.#taken.delete(pick.id);
    }
    for (const old of previous) {
      this.#leaving.delete(old);
      this.#hidden.set(old, false);
      this.#ground.putAway(old).catch(error => this.#ground.report(error));
    }
    for (const request of requests.values()) this.#leaving.delete(request);
    one.refresh();
    for (const [, pane] of this.#on(one.note)) this.#look(pane);
  }

  /** Who was not asked and why, by address; "" stands for everybody. `isSure`: he certainly wasn't, so the name may wait again. */
  async #ask({ key, note, tree, block, inside, to, press, terms }: { readonly key: string; readonly note: string; readonly tree: MarkdownTree; readonly block: Block; readonly inside: readonly PickedItem[]; readonly to: readonly Recipient[]; readonly press: Gesture; readonly terms: TermsShown }): Promise<ReadonlyMap<string, { readonly says: Name; readonly isSure: boolean; readonly retry?: boolean }>> {
    const { me, signal, fileOf } = this.#ground, asker = this.#asker, at = new Date(this.#ground.now()).toISOString();
    const all = (says: Name, isSure = true, retry = false) => new Map([["", { says, isSure, retry }]]);
    if (!asker) return all(whyNot("unavailable"));
    let sent = false, leftStore = false;
    try {
      const seat = seatOf(tree, block), passage = tree.source(seat), said = tree.source(block), place = placeOf(tree, HERE, spotOf([seat]));
      const now = await this.#ground.read(note, place);
      if (now.text.trim() !== passage.trim()) return all(whyNot("changed"));
      const file = await fileOf(note), here: Handle = { on: { to: "place", place: file + place }, seen: now.version, words: passage, why: "here" };
      const remote = to.filter(who => who.wish?.at);
      const names = remote.length === to.length ? [] : await namesOf(inside.map(pick => inWords(tree, block, said, pick)), fileOf);
      sent = true;
      const from: Send = {
        key, asker: me, words: said, names, to, dropped: [], about: aboutOf([here], names), answer: "below", source: null, at, signal, press, terms,
        leave: async () => { leftStore = true; },
      };
      const out = await asker.send(remote.length ? await this.#ground.calls!.prepare(from, file, note, tree.text) : from);
      if (remote.length && leftStore) {
        const comment = commentOf(key);
        for (const { agent } of remote) this.#comments.set(requestKey(key, agent), comment);
        this.#ground.calls!.show(comment);
        return new Map();
      }
      if ("stopped" in out) return all(whyNot(out.stopped, out));
      if (!out.open.length) return new Map();
      const left = await asker.discard(key);
      return new Map(out.open.map(({ ask, why, says }) => [addressKey(ask.to), { says: left ? whyNot("unsure") : whyNot(why === "unsure" ? "unavailable" : why, { says }), isSure: !left }]));
    } catch (error) {
      const isFailure = !(error instanceof Refusal) || error.code === "failed";
      if (isFailure) this.#ground.report(error);
      const readFailed: Name = { zh: words.readFailed[0], en: words.readFailed[1] };
      const checkFailed: Name = { zh: words.checkFailed[0], en: words.checkFailed[1] };
      const says: Name = isFailure ? (sent || (error instanceof Refusal && error.code === "failed") ? readFailed : whyNot("unavailable")) : error.says;
      if (!sent) return all(says, true, isFailure);
      let left: Stopped | null;
      try {
        left = await asker.discard(key);
      } catch (discardError) {
        if (!(discardError instanceof Refusal) || discardError.code === "failed") this.#ground.report(discardError);
        return leftStore ? all(checkFailed, false) : all(says, true, isFailure);
      }
      if (left) return all(whyNot("unsure"), false);
      return all(says, true, isFailure);
    }
  }
}
