import { whyNot } from "../../contracts/agent.ts";
import type { FileKey } from "../../contracts/document.ts";
import type { NotePaneId, NotePanelHost, NotePanelsCode, NotePickQuery, NotePickRun, PickedItem, PicksUpdate, TriggerCode } from "../../contracts/editor.ts";
import { aboutOf, addressKey, choiceOf, namesOf, recipients, requestKey, type Asker, type Handle, type RequestKey } from "../../contracts/mention.ts";
import { Refusal, type Gesture, type Name } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { placeOf, spotOf, type FileKey as PlaceFile, type Place } from "../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { ActionRow, AlertBar, Button, h, mount, Native, state, type Child, type Host, type Life, type Words } from "../../ui/index.ts";
import type { Going } from "./strip.ts";
import { words } from "./words.ts";

const RESTS = 250;
const HERE = "" as PlaceFile;

export interface Ground {
  readonly host: Host;
  readonly me: string;
  readonly signal: AbortSignal;
  now(): number;
  after(ms: number, key: string, run: () => void): void;
  report(error: unknown): void;
  press(event: Event): Gesture | undefined;
  nameOf(agent: Going["agent"]): Words;
  fileOf(path: string): Promise<FileKey>;
  read(path: string, at: Place): Promise<{ readonly version: string; readonly text: string }>;
  hasChoice(): boolean;
  draw(request: RequestKey, el: HTMLElement, life: Life): void;
  lines(going: readonly Going[], change: (id: string, value: string) => void, label: Words): Child;
}
interface Pane { note: string; picks: readonly PickedItem[]; text: (() => string) | null; refresh: () => void; panels: NotePanelHost | null }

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
  readonly #said = new Map<string, Name>();
  readonly #asked = new Map<string, RequestKey>();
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
      const pane = this.#paneOf({ pane: host.pane, note: host.note });
      pane.panels = host;
      return () => { pane.panels = null; };
    },
  };

  #safely<T>(work: () => T): T | undefined { try { return work(); } catch (error) { this.#ground.report(error); return undefined; } }
  #paneOf({ pane, note }: { readonly pane: NotePaneId; readonly note: string }): Pane {
    let one = this.#panes.get(pane);
    if (!one) this.#panes.set(pane, one = { note, picks: [], text: null, refresh: () => undefined, panels: null });
    one.note = note;
    return one;
  }
  #heard({ pane, note, picks, why, refresh }: PicksUpdate): void {
    const one = this.#paneOf({ pane, note });
    if (why === "closed") {
      for (const { id } of one.picks) this.#stands.delete(id);
      one.picks = [];
      return;
    }
    Object.assign(one, { picks, refresh });
    this.#later(pane, one);
  }
  #shown({ pane, note, pick, text }: NotePickQuery): { label: string; ariaLabel: string } | null {
    const choice = choiceOf(pick.value);
    if (choice?.target.to !== "agent" || !choice.ask || this.#taken.has(pick.id)) return null;
    const one = this.#paneOf({ pane, note });
    one.text = text;
    if (!one.picks.some(({ id }) => id === pick.id)) one.picks = [...one.picks, pick];
    if (!this.#stands.has(pick.id)) this.#stands.set(pick.id, this.#asks(pick, parse(text())));
    this.#later(pane, one);
    if (!this.#waits(pick)) return null;
    const at = this.#ground.host.language.peek() === "zh" ? 0 : 1;
    return { label: words.askHere[at], ariaLabel: words.askAbout[at].replace("{agent}", this.#ground.nameOf(choice.target)[at]) };
  }

  #now(pick: PickedItem): PickedItem { return { ...pick, value: this.#values.get(pick.id) ?? pick.value }; }
  #asks(pick: PickedItem, tree: MarkdownTree): boolean { return recipients([this.#now(pick)], tree, null, []).to.length > 0; }
  #waits({ id }: PickedItem): boolean { return !this.#taken.has(id) && this.#stands.get(id) === true; }

  #later(pane: NotePaneId, one: Pane): void {
    this.#ground.after(RESTS, `note:${pane}`, () => { if (one.picks.length) this.#look(one); else one.panels?.set([]); });
  }
  #look(one: Pane): void {
    if (!one.text) return;
    const tree = parse(one.text());
    let isNew = false;
    for (const pick of one.picks) {
      const stands = this.#asks(pick, tree);
      isNew ||= stands !== this.#stands.get(pick.id);
      this.#stands.set(pick.id, stands);
    }
    if (isNew) one.refresh();
    this.#draw(one, tree);
  }

  #draw(one: Pane, tree: MarkdownTree): void {
    this.#drawn.value += 1;
    if (!one.panels) return;
    const shown = one.picks.filter(pick => this.#said.has(pick.id) || this.#asked.has(pick.id) || this.#waits(pick) && this.#ground.hasChoice());
    one.panels.set([...Map.groupBy(shown, pick => tree.blockAt(pick.from)).values()].map(picks => {
      const [{ id, to }] = picks as [PickedItem, ...PickedItem[]], ids = new Set(picks.map(({ id }) => id));
      return {
        id, pickId: id, at: to, key: [...ids].join("+"),
        render: el => {
          const box = mount(this.#ground.host, el, () => { void this.#drawn.value; return this.#lines(one, one.picks.filter(pick => ids.has(pick.id))); });
          return () => box.end();
        },
      };
    }));
  }
  #lines(one: Pane, picks: readonly PickedItem[]): Child {
    const said = picks.map(({ id }) => this.#said.get(id)).find(Boolean), going = new Map<string, Going>();
    for (const pick of picks.filter(one => this.#waits(one)).map(one => this.#now(one))) {
      const choice = choiceOf(pick.value);
      if (choice?.target.to !== "agent") continue;
      const key = addressKey(choice.target);
      going.set(key, { agent: choice.target, how: "asked", choice, picks: [...going.get(key)?.picks ?? [], pick] });
    }
    const asked = new Set(picks.flatMap(({ id }) => this.#asked.get(id) ?? []));
    return [
      ...[...asked].flatMap(request => [
        h(Native, { key: request, mount: (el: HTMLElement, life: Life) => this.#ground.draw(request, el, life) }),
        h(ActionRow, { key: `hide ${request}`, label: words.asked }, h(Button, { label: words.hide, onPress: () => {
          for (const [id, of] of this.#asked) if (of === request) this.#asked.delete(id);
          this.#look(one);
        } })),
      ]),
      said && h(AlertBar, { key: "said", tone: "warn", text: [said.zh, said.en] }),
      this.#ground.hasChoice() && this.#ground.lines([...going.values()], (id, value) => { this.#values.set(id, value); this.#look(one); }, words.asked),
    ];
  }

  async #act({ pane, note, at, text, event }: NotePickRun): Promise<void> {
    const press = this.#ground.press(event), one = this.#panes.get(pane), tree = parse(text());
    if (!one) return;
    one.text = text;
    const block = [at, at - 1].map(at => at < 0 ? null : tree.blockAt(at)).find(block => block && one.picks.some(pick => tree.blockAt(pick.from) === block));
    if (!block) return;
    const inside = one.picks.filter(pick => tree.blockAt(pick.from) === block), picks = inside.filter(pick => !this.#taken.has(pick.id) && this.#asks(pick, tree));
    if (!picks.length) return this.#look(one);
    for (const { id } of picks) { this.#taken.add(id); this.#said.delete(id); }
    one.refresh();
    this.#draw(one, tree);
    const key = `note:${crypto.randomUUID()}`, open = await this.#ask({ key, note, tree, block, inside: inside.map(pick => this.#now(pick)), picks: picks.map(pick => this.#now(pick)), press });
    for (const pick of picks) {
      const target = choiceOf(pick.value)?.target, no = open.get(target?.to === "agent" ? addressKey(target) : "") ?? open.get("");
      if (!no) { if (target?.to === "agent") this.#asked.set(pick.id, requestKey(key, target)); continue; }
      this.#said.set(pick.id, no.says);
      if (no.isSure) this.#taken.delete(pick.id);
    }
    one.refresh();
    this.#look(one);
  }

  /** Who was not asked and why, by address; "" stands for everybody. `isSure`: he certainly wasn't, so the name may wait again. */
  async #ask({ key, note, tree, block, inside, picks, press }: { readonly key: string; readonly note: string; readonly tree: MarkdownTree; readonly block: Block; readonly inside: readonly PickedItem[]; readonly picks: readonly PickedItem[]; readonly press: Gesture | undefined }): Promise<ReadonlyMap<string, { readonly says: Name; readonly isSure: boolean }>> {
    const { me, signal, fileOf } = this.#ground, asker = this.#asker, at = new Date(this.#ground.now()).toISOString();
    const all = (says: Name, isSure = true) => new Map([["", { says, isSure }]]);
    if (!asker) return all(whyNot("unavailable"));
    try {
      const seat = seatOf(tree, block), passage = tree.source(seat), said = tree.source(block), place = placeOf(tree, HERE, spotOf([seat]));
      const now = await this.#ground.read(note, place);
      if (now.text.trim() !== passage.trim()) return all(whyNot("changed"));
      const file = await fileOf(note), here: Handle = { on: { to: "place", place: file + place }, seen: now.version, words: passage, why: "here" };
      const names = await namesOf(inside.map(pick => inWords(tree, block, said, pick)), fileOf);
      const out = await asker.send({
        key, asker: me, words: said, names, to: recipients(picks, tree, null, []).to, dropped: [], about: aboutOf([here], names), answer: "below", source: null, at, signal, press,
        leave: async () => undefined,
      });
      if ("stopped" in out) return all(whyNot(out.stopped));
      if (!out.open.length) return new Map();
      const left = await asker.discard(key);
      return new Map(out.open.map(({ ask, why }) => [addressKey(ask.to), { says: whyNot(left ? "unsure" : why === "unsure" ? "unavailable" : why), isSure: !left }]));
    } catch (error) {
      if (!(error instanceof Refusal)) this.#ground.report(error);
      const left = await asker.discard(key).catch(() => ({ stopped: "unsure" as const }));
      return all(left ? whyNot("unsure") : error instanceof Refusal ? error.says : whyNot("unavailable"), !left);
    }
  }
}
