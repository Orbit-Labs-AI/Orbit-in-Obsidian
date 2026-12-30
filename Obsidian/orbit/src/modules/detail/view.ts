import { watchPoint } from "../../shared/points.ts";
import { copyLinkMenu, history, tabs, noRoom, type Act, type ItemNow, type Line, type Row, type Seen, type SplitPart, type Step, type Text, type Values, type Whole } from "../../contracts/detail.ts";
import type { ComposerHandle } from "../../contracts/editor.ts";
import { identityChanged, identityReads, openIdentity, type IdentityReads, type KeyText, type RecordProof } from "../../contracts/identity.ts";
import { Refusal } from "../../kernel/index.ts";
import type { Day, Key, Name, Open, Revision, Stamp } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorInput } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { privateWords } from "../../shared/private.ts";
import { rankIn } from "../../shared/rank.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Checkbox, Chip, claimKeys, confirm, Contribution, dayWords, derived, Disclosure, fill, formatDay, h, ItemLink, KeptAfterDelete, lastPress, list, menu, Native, needsUnprovenSign, notes, Pair, popover, ProofMark, sentence, state, StateMark, Time, toast, UnfoldingAction, WritingField,
  type Child, type Fold, type From, type Half, type Life, type Line as MenuLine, type Moves, type Opened as Unfolded, type Property, type Spot, type State, type ToolbarAction, type Verdict, type Words,
} from "../../ui/index.ts";
import type { DraftTarget, SavedDraft } from "./drafts.ts";
import { Page, shownOf, type Part, type Rival, type Version } from "./page.ts";
import { arrange, controlOf, hasValue, ticked } from "./rules.ts";
import type { Screen } from "./screen.ts";
import { both, idOf, inside, Opened, pair, sentOf, text, View, words, type CloseSlip, type DetailForm, type Held } from "./base-view.ts";
import { BlankView } from "./blank-view.ts";

export { BlankView, pair, sentOf, type DetailForm };

export const momentOf = (at: string): Words => {
  const time = new Date(at);
  return both(language => `${formatDay(localDay(at) as Day, language)} ${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`);
};
const LINKED = ["task", "decision", "project"] as const;
/** What a link to an item leads to, for its sign and for whoever hears it read. */
const kindOf = (item: Key) => LINKED.find(kind => item.startsWith(`${kind}:`)) ?? "task";

/** To add to the centre is the one act of an item, as long as no step is the next. */
function mainOf(page: Page): Part | undefined {
  const now = page.now.value;
  return now?.fate === "here" && !now.next ? page.parts.find(({ name, data }) => data.place === "centre" && data.add && page.may(name)) : undefined;
}
const splitSlot = (name: string) => `add:split:${name}`;
function arrangedOf(page: Page, drafts?: ReadonlyMap<string, SavedDraft>, focused?: ReadonlySet<string>, begun?: ReadonlySet<string>) {
  const values = shownOf(page.now.value)?.values ?? {};
  const filled = new Set(page.parts.filter(({ name, data }) => {
    if (drafts?.has(`add:${name}`) || drafts?.has(splitSlot(name))) return true;
    if (data.as === "text") return Boolean(page.text(name)?.text || drafts?.has(name) || begun?.has(name));
    const rows = page.rows[name];
    return rows ? (rows.value?.length ?? 0) > 0 : data.as === "own" && page.says[name]?.value !== null;
  }).map(part => part.name));
  const main = mainOf(page), told = page.parts.flatMap(({ name, data }) => data.place === "centre" ? page.says[name]?.value ?? [] : []);
  const found = arrange(page.data, Object.fromEntries(page.parts.map(part => [part.name, part.data])), values, filled, name => page.may(name), page.stay.workspace.kind, (shownOf(page.now.value)?.path.length ?? 0) > 0, told);
  const out = main ? { ...found, add: found.add.filter(name => name !== main.name) } : found;
  if (!drafts?.size && !focused?.size) return out;
  const hasFieldDraft = (name: string) => Boolean(drafts?.has(name) || drafts?.has(`add:${name}`) || focused?.has(name));
  const extra = out.add.filter(name => hasFieldDraft(name) && page.data.fields[name]?.in === "facts");
  const pathDrafts = Object.entries(page.data.fields)
    .filter(([name, field]) => field.in === "path" && field.write && page.may(name) && hasFieldDraft(name) && !out.facts.includes(name))
    .map(([name]) => name);
  const more = [...pathDrafts, ...extra];
  return more.length ? { ...out, facts: [...out.facts, ...more], add: out.add.filter(name => !extra.includes(name)) } : out;
}

export class PageView extends View {
  readonly page: Page;
  /** What was asked for under Add: a text that has no words yet, or a part that is being changed. */
  readonly #begun = state<ReadonlySet<string>>(new Set());
  readonly historyAt = state<{ act: string } | null>(null);
  /** What a link leads to stands open, whatever this person has folded. */
  readonly #unfolded = state<Unfolded>(undefined);
  readonly #lists = new Map<string, Omit<Parameters<typeof list<Row>>[0], "rows">>();
  readonly #restoredStep = state<string | null>(null);
  /** The part whose new one is being typed, in place of the line of actions. */
  readonly #typing = state<string | null>(null);
  #stepComposer: ComposerHandle | null = null;
  readonly #identity = state<IdentityReads | undefined>(undefined);
  readonly #identityTick = state(0);
  /** The competing versions whose text stands whole, by conflict and side. */
  readonly #whole = state<ReadonlySet<string>>(new Set());

  constructor(screen: Screen, page: Page, life: Life) {
    const { stay } = page;
    super(screen, {
      data: page.data, key: page.key, stay, values: () => shownOf(page.now.value)?.values ?? {}, seen: () => page.item, change: (name, value, event, seen) => page.change(name, value, event, seen ?? undefined), may: name => page.may(name), whyNot: name => page.whyNot(name), mayMake: name => page.mayMake(name), make: (name, words, event, seen, key) => page.make(name, words, event, seen ?? undefined, key),
      choices: name => page.choices(name), nameOf: (name, value) => { void this.#identityTick.value; void this.#identity.value; return page.code.nameOf(name, value, stay); },
      problem: name => { const found = page.troubles.peek().get(name); return found ? { says: found.says, changed: Boolean(found.wanted) } : null; }, forget: name => page.forget(name),
    }, stay.workspace.kind, life, page.parts.map(part => part.name));
    this.page = page;
    const { drafts } = this;
    life.own(page.writes({ settle: () => drafts.settle(), get field() { return drafts.writing; } }));
    const tabOf = (partName: string): string => page.parts.find(part => part.name === partName)?.data.tab?.id ?? partName;
    const reveal = derived(() => {
      const name = this.#targetPart();
      if (name && page.parts.some(part => part.name === name)) return tabOf(name);
      const { folded, facts, advanced } = this.arranged.value;
      if (name && [...facts, ...advanced].includes(name)) return "facts";
      const draftPart = folded.find(part => this.restoredDraft(`add:${part}`) || this.restoredDraft(splitSlot(part)));
      return draftPart ? tabOf(draftPart) :
        ([...facts, ...advanced].some(field => this.restoredDraft(field) || this.restoredDraft(`add:${field}`)) ? "facts" : undefined);
    });
    life.effect(() => {
      void screen.desk.atTurn.value;
      const target = reveal.value;
      if (target) this.#unfolded.value = target;
    });
    let openedStep: string | null = null;
    life.effect(() => {
      const at = screen.desk.at.value, now = page.now.value;
      if (!at?.startsWith("step:")) { openedStep = null; return; }
      if (openedStep === at || page.question.peek() || !now || !("steps" in now)) return;
      const step = now.steps.find(one => one.id === at.slice(5) && one.words);
      if (!step) return;
      openedStep = at;
      void page.take(step, null, true);
    });
    if (typeof stay.items === "function") {
      life.own(watchPoint(stay, identityReads, code => { this.#identity.value = code; }).dispose);
    }
    if (typeof stay.on === "function") {
      stay.on(identityChanged, () => { this.#identityTick.value += 1; });
    }
  }

  protected override async draftDone(draft: SavedDraft): Promise<boolean> {
    if (!draft.sending) return false;
    const { stay } = this.screen.desk.ports;
    const seen = this.page.item ?? { key: this.page.key, title: "", revision: "" as Revision };
    const split = this.page.parts.find(part => splitSlot(part.name) === draft.slot)?.code?.split;
    if (split) return (await stay.became(split.act(seen, []).by, draft.sending)).is === "done";
    if (draft.slot.startsWith("add:")) {
      const name = draft.slot.slice(4), part = this.page.parts.find(one => one.name === name)?.data;
      if (part?.add?.typed) {
        const op = (part.add.typed as (item: Seen, words: string, rank: string) => Act)(seen, draft.text || "x", "a").by;
        return (await stay.became(op, draft.sending)).is === "done";
      }
      const field = this.page.data.fields[name];
      if (field?.make) {
        const outcome = await stay.became(field.make.act(draft.text || "x").by, draft.sending);
        if (outcome.is !== "done") return false;
        if (!field.write) return true;
        const writeOp = (field.write as (item: Seen, value: unknown) => Act)(seen, (field.make.made as (out: unknown) => unknown)(outcome.out)).by;
        return (await stay.became(writeOp, `${draft.sending}:set`)).is === "done";
      }
    }
    if (draft.slot.startsWith("step:")) {
      const id = draft.slot.slice(5), now = this.page.now.peek();
      const step = now && "steps" in now ? now.steps.find(one => one.id === id) : undefined;
      if (step) return (await stay.became(step.act({ words: draft.text, along: [] }).by, draft.sending)).is === "done";
    }
    return false;
  }

  whereProp(): Property | null {
    const step = shownOf(this.page.now.value)?.path.at(-1);
    if (!step) return null;
    const { title, item } = step;
    const label = item?.startsWith("project:") && this.page.data.fields["project"] ? this.nameOf("project")
      : item && this.page.data.fields["parent"] ? this.nameOf("parent") : words.where;
    return {
      id: "where",
      name: label,
      icon: "folder",
      quiet: false,
      draw: item ? h(ItemLink, { title, to: kindOf(item), bare: true, onOpen: beside => { this.go(item, beside); } }) : asWritten(title),
    };
  }
  /** The one line that puts it somewhere else, among what can be added while it is nowhere yet. */
  moves(placed: boolean): readonly MenuLine[] {
    const { page } = this, places = Object.keys(page.data.fields).filter(name => page.data.fields[name]!.in === "path" && page.may(name));
    return places.length > 0 && placed === (shownOf(page.now.value)?.path.length ?? 0) > 0 ? [{ id: "detail.place", icon: "folder-input", label: placed ? words.elsewhere : words.belongs, onPress: menu(() => this.places(places)) }] : [];
  }
  places(names: readonly string[]) {
    const values = this.source.values(), seen = this.source.seen();
    return [
      ...names.filter(name => this.offers(name, [])).map(name => { const label = this.nameOf(name); return { id: `detail.${name}`, label, onPress: popover({ title: label, head: "heard", draw: close => this.opened(name, close) }) }; }),
      ...names.filter(name => hasValue(values[name])).map(name => ({ id: `detail.${name}.out`, label: fill(words.out, { title: this.said(name, values[name])! }), onPress: ({ event }: From) => this.commit(name, null, event, seen) })),
    ];
  }
  heading(): Child {
    const now = this.page.now.value, shown = shownOf(now);
    return shown ? this.written(Object.entries(this.page.data.fields).find(([, field]) => field.in === "title")![0], "line") : undefined;
  }
  tools(): readonly ToolbarAction[] {
    const trail = this.screen.desk.trail.value, at = trail ? trail.among.indexOf(trail.anchor) : -1, go = (step: 1 | -1) => () => this.screen.desk.go(step);
    const tools = shownOf(this.page.now.value)?.tools?.map(({ id, icon, name, run }): ToolbarAction => ({
      id, icon, label: pair(name), onPress: ({ event }) => run(event),
    })) ?? [];
    return at < 0 || trail!.among.length < 2 ? tools : [
      ...tools,
      { id: "previous", icon: "chevron-up", label: words.previous, onPress: go(-1), ...(at === 0 && { blocked: words.nothing }) },
      { id: "next", icon: "chevron-down", label: words.next, onPress: go(1), ...(at === trail!.among.length - 1 && { blocked: words.nothing }) },
    ];
  }
  go(item: Key, beside = false) { return this.screen.pair.open({ item, beside }, false, this.screen.desk); }

  written(name: string, shape: "line" | "long"): Child {
    const { page, screen } = this, field = page.data.fields[name]!, base = page.text(name), label = this.nameOf(name);
    const hint = field.in === "text" ? page.data.parts[name]?.empty : undefined;
    if (!base) return sentence(words.loading, {}, "side");
    if (!base.text && field.in === "text" && (this.otherAccount || !field.write || !page.may(name))) return undefined;
    if (field.literal) return h(Native, { key: `${page.key}:${name}:${base.revision}`, mount: (element: HTMLElement) => { element.textContent = base.text; } });
    if (this.otherAccount || !field.write || !page.may(name)) return h(Native, { key: `${page.key}:${name}:${this.otherAccount ? "other:" : ""}${base.revision}`, mount: (element: HTMLElement, life: Life) => { screen.writing(life).show(element, { text: base.text, shape }); } });
    return h(Native, { key: `${page.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const kept = screen.writing(life).text(element, {
        ...(/^(task|decision):/.test(page.key) && { askAbout: page.key, asksAgents: true }),
        shape, get label() { return screen.say(label); }, draft: this.draft(name), base, get hint() { return hint ? screen.say(pair(hint)) : ""; },
        send: async (typed, { base: from, picks }) => screen.sent(await page.save(name, typed, (from ?? base) as Text, picks)),
        ...(shape === "long" && { onTick: async tick => {
          const now = page.text(name), next = now && ticked(now.text, tick);
          if (!next) return { failed: screen.say(words.moved) };
          const saved = await page.save(name, next, now);
          return "done" in saved ? { done: true, base: saved.base ?? { text: next, revision: now.revision } } : { failed: "failed" in saved ? screen.say(pair(saved.failed)) : screen.say(words.moved) };
        } }),
      });
      let last = base.revision;
      life.own(page.writes(kept));
      if (field.in === "title") { element.tabIndex = -1; element.setAttribute("data-first", ""); }
      if (this.#begun.peek().has(name) && !base.text) kept.edit();
      life.effect(() => { page.now.value; const now = page.text(name); if (now && now.revision !== last) { last = now.revision; kept.changed(now); } });
      life.effect(() => {
        if (screen.desk.at.value !== name) return;
        life.frame(() => {
          if (life.ended || screen.desk.at.peek() !== name) return;
          (kept.field ?? kept.edit()).focus("end");
          element.scrollIntoView({ block: "center" });
        });
      });
    } });
  }

  #author(input: AuthorInput) {
    void this.#identityTick.value;
    const { stay } = this.page;
    return nameAuthor(input, {
      me: stay.me,
      workspace: this.workspace,
      identity: this.#identity.value,
      nameOf: id => stay.nameOf(id),
    });
  }
  authorName(input: AuthorInput): Words { return authorLabel(this.#author(input)); }
  proof(): RecordProof | null {
    void this.#identityTick.value;
    return this.page.proof(this.#identity.value);
  }
  proofOfItem(key: Key): RecordProof | null {
    void this.#identityTick.value;
    return this.page.proofOfItem(key, this.#identity.value);
  }
  proofOfStamp(stamp: Stamp | null | undefined): RecordProof {
    void this.#identityTick.value;
    return this.page.proofOfStamp(stamp, this.#identity.value);
  }
  credits(stamp: Stamp | null | undefined): boolean {
    void this.#identityTick.value;
    return this.page.credits(stamp, this.#identity.value);
  }
  inspectDevice(key: KeyText): void {
    void Promise.resolve(this.page.stay.call(openIdentity, { source: key })).catch(error => {
      if (!(error instanceof Refusal)) this.screen.ui.host.report(error);
    });
  }

  wrote(stamp: Stamp | null): Words {
    if (!stamp) return words.nothing;
    const by = authorOf(stamp), at = writtenAt(stamp);
    const when = at ? momentOf(at) : null;
    if (!by || !this.credits(stamp)) return this.workspace === "solo" ? (when ?? words.unknownOrigin) : (when ? fill(words.wroteBy, { who: words.unknownOrigin, when }) : words.unknownOrigin);
    const named = this.#author(stamp);
    if (this.workspace === "solo" && named.you) return when ?? words.unknownOrigin;
    const who = authorLabel(named);
    return when ? fill(words.wroteBy, { who, when }) : who;
  }
  version({ path, field }: Pick<Rival, "path" | "field">, { value }: Version): Words {
    const described = this.page.code.version?.(this.page.key, path, value, this.page.stay);
    if (described !== undefined) return asWritten(described);
    const known = path === field && this.page.data.fields[field], type = this.page.typeOf(field);
    if (!type) return words.unreadable;
    if (!hasValue(value)) return words.nothing;
    if (known) return this.said(field, value) ?? words.nothing;
    if (typeof value === "object") return words.unreadable;
    if (typeof value === "string") {
      if (type.keys || type.of?.keys) {
        const name = this.page.stay.nameOf(value);
        return name === value ? words.unreadable : asWritten(name);
      }
      return pair(this.options(type)[value] ?? { zh: value, en: value });
    }
    return value === true ? words.yes : asWritten(text(value));
  }
  /** A text that the box would show past six lines, so that the way to the whole stands under it. */
  #folded(text: string): boolean { return text.split("\n").length > 6 || [...text].length > 360; }
  rivals(): Child {
    const { page, screen } = this, now = page.now.value, settles = now?.fate === "here" ? now.settles : undefined;
    return page.rivals.value.map(rival => {
      const { path, field, long, here, other } = rival, name = pair(rival.name), title = fill(words.versionsTitle, { name: inside(name) ?? name }), ready = !long || here.text !== undefined && other.text !== undefined, key = `rival:${path}:${other.wrote.act}`;
      const first = this.version(rival, here), second = this.version(rival, other);
      const free = ready && (long || first !== words.unreadable && second !== words.unreadable) && (settles ?? (!page.data.fields[field]?.write || page.may(field))), settle = (take: "this" | "other") => ({ event }: From) => page.settle(rival, take, event);
      const half = (side: "here" | "other", said: Words, stamp: Words, wrote: Stamp | null): Half => {
        const slot = `${key}:${side}`, text = long ? (side === "here" ? here.text : other.text) : undefined, open = this.#whole.value.has(slot), cut = Boolean(text !== undefined && this.#folded(text));
        const body: Child = long
          ? [
              text !== undefined ? h(Native, { key: `${slot}:${open ? "whole" : "cut"}`, mount: (element: HTMLElement, life: Life) => {
                if (cut && !open) element.dataset["cut"] = "";
                screen.writing(life).show(element, { text, shape: "short" });
              } }) : sentence(words.loading, {}, "side"),
              cut && h(Button, { key: "more", label: open ? words.showLess : words.showAll, onPress: () => {
                const next = new Set(this.#whole.peek());
                if (open) next.delete(slot); else next.add(slot);
                this.#whole.value = next;
              } }),
            ]
          : sentence(said, {});
        return {
          head: [sentence(fill(side === "here" ? words.shownHere : words.otherOne, { when: stamp }), {}, "side"), h(ProofMark, { key: "proof", proof: this.proofOfStamp(wrote), mode: "badge", onInspect: (one: KeyText) => this.inspectDevice(one) })], body,
          act: free && h(Button, { key: "keep", label: words.keep, onPress: settle(side === "here" ? "this" : "other") }),
        };
      };
      return h(AlertBar, { key, tone: "warn", text: title,
        body: h(Pair, { label: title, first: half("here", first, this.wrote(here.wrote), here.wrote), second: half("other", second, this.wrote(other.wrote), other.wrote) }) });
    });
  }

  /** `listed`: in a row, where a day is written the short way of every list. */
  lineWords(line: Line, { linked = false, listed = false } = {}): Words {
    return fill(pair(line.words), Object.fromEntries(Object.entries(line.with ?? {}).flatMap(([name, one]) => typeof one === "object" && "item" in one ? [[name, linked ? [`{${name}}`, `{${name}}`] as const : one.title]] : [[name, typeof one !== "object" || "zh" in one ? one : "at" in one ? momentOf(one.at) : "day" in one ? inside(listed ? dayWords(one.day) : both(language => formatDay(one.day, language)))! : this.authorName(one)]])));
  }
  line(line: Line, at: number): Child {
    const read = line.read;
    if (read && this.page.parts.some(part => part.name === history.id)) return h(AlertBar, { key: `line:${at}`, text: this.lineWords(line), exits: [{
      label: ["阅读全文", "Read all"], onPress: () => { this.historyAt.value = { act: read }; this.#unfolded.value = tabs.history.id; },
    }] });
    const places = Object.fromEntries(Object.entries(line.with ?? {}).flatMap(([name, one]) => typeof one === "object" && "item" in one ? [[name, h(ItemLink, { title: one.title, to: kindOf(one.item), bare: true, onOpen: beside => { this.go(one.item, beside); } })]] : []));
    const { mends } = line, exits = mends && this.page.may(mends.field) ? { exits: [{ label: pair(mends.name), onPress: popover({ title: this.nameOf(mends.field), head: "heard", draw: close => this.opened(mends.field, close) }) }] as const } : {};
    return h(AlertBar, { key: `line:${at}`, text: this.lineWords(line, { linked: true }), places, tone: line.tone ?? "ink", ...exits });
  }

  troubles(): Child {
    const { page } = this, item = shownOf(page.now.value)?.item, open = this.openSlips.value;
    return [...page.troubles.value].filter(([spot, { wanted }]) => Boolean(wanted) || !open.has(spot)).map(([spot, { says, wanted }]) => {
      const name = page.data.fields[spot] ? this.nameOf(spot) : undefined, value = wanted && this.said(spot, wanted.value);
      const exits = wanted && item && page.may(spot) ? { exits: [{ label: value ? fill(words.anyway, { value }) : words.clearAnyway, onPress: ({ event }: From) => page.change(spot, wanted.value, event, item) }] as const } : {};
      return h(AlertBar, { key: `trouble:${spot}`, tone: "crit", text: name ? fill(words.refused, { field: name, reason: pair(says) }) : fill(words.stepRefused, { reason: pair(says) }), ...exits, onDismiss: () => { page.forget(spot); } });
    });
  }

  take(step: Step, from: From, asked?: boolean): Promise<unknown> { return this.page.take(step, from.event, asked); }
  /** What can be done with the item, and its menu, which stands at the end of the tabs where nothing else can be done now. */
  steps(tabs: boolean): { readonly row?: Child; readonly end?: Child } {
    const now = this.page.now.value;
    if (now?.fate !== "here") return {};
    const main = this.main();
    const offered = this.offered(now.steps);
    const more = this.rare().length > 0 ? h(UnfoldingAction, { key: "all", icon: "ellipsis", words: "icon", label: words.all, onPress: menu(() => this.rare()) }) : null;
    if (!main && !offered.length) return more ? tabs ? { end: more } : { row: h(ActionRow, { label: words.doable, end: more }) } : {};
    return { row: h(ActionRow, { label: words.doable, ...(more && { end: more }) },
      main && h(Button, { key: "main", icon: "plus", label: pair(main.data.add!.name), tone: "main", onPress: () => { this.begin(); } }),
      ...offered.map(step => h(Button, { key: step.id, icon: step.icon, label: pair(step.name), tone: step.id === now.next ? "main" : "quiet", onPress: (from: From) => this.take(step, from) }))) };
  }
  main(): Part | undefined { return mainOf(this.page); }
  override begin(name?: string): void {
    if (name !== undefined) { this.#begun.value = new Set([...this.#begun.peek(), name]); return; }
    const main = this.main();
    if (!main || this.page.question.peek()) return;
    this.openSlips.value = new Set(this.openSlips.peek()).add(`add:${main.name}`);
    this.#typing.value = main.name;
  }
  #typed(slot: string): void {
    const left = new Set(this.openSlips.peek());
    left.delete(slot);
    this.openSlips.value = left;
    this.#typing.value = null;
  }
  /** One after the other: each is made with Enter, and the line stays for the next until one leaves it. */
  typing({ name, data }: Part): Child {
    const { page, screen } = this, slot = `add:${name}`, label = screen.say(pair(data.add!.name));
    return h(Native, { key: `typing:${name}`, mount: (element: HTMLElement, life: Life) => {
      const press = lastPress(element, life), onCancel = () => { this.#typed(slot); this.#backToActs(); }, composer = screen.writing(life).composer(element, {
        shape: "line", label, hint: label, draft: this.draft(slot), sendLabel: screen.say(words.create), onCancel,
        send: async (typed, sending) => await page.add(name, { words: typed.trim(), key: sending.key }, press()) ? { done: true } : { failed: screen.say(pair(page.troubles.peek().get(name)?.says ?? { zh: words.notSaved[0], en: words.notSaved[1] })) },
      });
      life.own(page.writes({ settle: () => composer.settle(), get field() { return !composer.field.empty; } }));
      this.#endsByEscape(element, life, onCancel);
      composer.field.focus();
    } });
  }
  /** Escape ends what is typed there, not the dialog around it. The words wait as a draft. */
  #endsByEscape(element: HTMLElement, life: Life, end: () => void): void {
    claimKeys(this.screen.ui.here, life, event => {
      if (event.key !== "Escape" || !element.contains(event.target as Node | null)) return false;
      end();
      return true;
    });
  }
  /** The pages below in the same dialog keep their own acts, inert and out of sight. */
  #backToActs(): void {
    this.life.frame(() => { this.form?.layer.element.querySelector<HTMLElement>(".orbit-dialog-body:not([inert]) button[data-tone='main']")?.focus(); });
  }
  /** Leaves the dialog for the place where all of them are at home. */
  async leaveFor({ act }: Whole): Promise<void> {
    const { page, screen } = this, { report, stay } = screen.desk.ports;
    if (!await screen.leaves(page)) return;
    screen.close();
    await stay.call(act.by, act.input).then(() => {}, report);
  }
  /** The next step and one beside it. All others stand in the list of what can be done. */
  offered(steps: readonly Step[]): readonly Step[] {
    const now = this.page.now.value, next = now?.fate === "here" ? now.next : undefined, plain = steps.filter(step => !step.rare);
    const picked = [...plain.filter(step => step.id === next), ...plain.filter(step => step.id !== next).slice(0, 1)];
    return this.isPhone() ? picked.slice(0, 1) : picked;
  }
  states(): readonly MenuLine[] {
    const now = this.page.now.value;
    return now?.fate !== "here" ? [] : now.steps.filter(step => !step.destroys).map(step => ({ id: `detail.${step.id}`, icon: step.icon, label: pair(step.name), onPress: (from: From) => this.take(step, from) }));
  }
  rare(): readonly MenuLine[] {
    const { page, screen: { ui } } = this, now = page.now.value;
    if (now?.fate !== "here") return [];
    const offered = this.offered(now.steps);
    const act = (steps: readonly Step[]) => steps.map(step => ({ id: `detail.${step.id}`, icon: step.icon, label: pair(step.name), ...(step.destroys && { section: "danger" as const }), onPress: (from: From) => this.take(step, from) })), left = now.steps.filter(step => !offered.includes(step));
    return [
      ...act(left.filter(step => !step.destroys)),
      ...now.steps.filter(step => step.words && !step.words.needed).map(step => ({ id: `detail.${step.id}.words`, icon: "pencil", label: fill(words.withWords, { name: pair(step.name) }), onPress: (from: From) => this.take(step, from, true) })),
      ...this.moves(true), ...ui.lines(page.data.kind, { id: page.key }), ...ui.lines("item", { item: page.key }).filter(line => !(shownOf(now)?.private && line.id === copyLinkMenu.id)),
      ...this.tools().map(tool => ({ ...tool, id: `detail.${tool.id}`, section: "open" as const })),
      ...this.screen.places(page).map(line => ({ ...line, section: "open" as const })),
      ...act(left.filter(step => step.destroys)),
    ];
  }

  question(): Child {
    const { step, gone } = this.page.question.value!;
    return gone ? h(AlertBar, { key: "question", tone: "warn", text: words.gone, exits: [{ label: words.close, onPress: () => { this.page.drop(); } }] }) : this.reason(step);
  }
  reason(step: Step): Child {
    const { page, screen } = this, { words: asked } = step, slot = `step:${step.id}`;
    return [
      h(Native, { key: `reason:${step.id}`, mount: (element: HTMLElement, life: Life) => {
        const label = () => screen.say(pair(asked!.name)), press = lastPress(element, life), onCancel = () => { page.drop(); this.#backToActs(); };
        this.#restoredStep.value = this.drafts.hasOnDisk(slot) ? step.id : null;
        const composer = screen.writing(life).composer(element, {
          shape: "short", get label() { return label(); }, get hint() { return label(); }, draft: this.draft(slot), get sendLabel() { return screen.say(pair(step.name)); }, get sendEmpty() { return asked!.needed ? "" : screen.say(pair(step.name)); }, onCancel,
          send: async (typed, sending) => await page.confirm(typed, press(), sending.key) ? { done: true } : { failed: screen.say(page.troubles.peek().get(step.id) ? pair(page.troubles.peek().get(step.id)!.says) : words.gone) },
        });
        this.#stepComposer = composer;
        this.#endsByEscape(element, life, onCancel);
        life.own(() => { if (this.#stepComposer === composer) this.#stepComposer = null; if (this.#restoredStep.peek() === step.id) this.#restoredStep.value = null; });
        life.own(page.writes({ settle: () => composer.settle(), get field() { return !composer.field.empty; }, text: () => composer.field.text }));
        composer.field.focus();
      } }),
      this.#restoredStep.value === step.id && this.hasDraft(slot) && sentence(words.draftStepActs, {
        discard: h(Button, { label: words.discard, onPress: () => { this.#restoredStep.value = null; void this.#stepComposer?.discard(); } }),
      }, "side"),
    ];
  }

  rows(part: Part): Omit<Parameters<typeof list<Row>>[0], "rows"> {
    const { page } = this, { name, data } = part;
    let found = this.#lists.get(name);
    if (found) return found;
    const at = (row: Row) => (page.rows[name]!.peek() ?? []).findIndex(one => one.key === row.key);
    const actions = (row: Row): readonly ToolbarAction[] => {
      if (!page.writable) return [];
      const place = at(row), last = (page.rows[name]!.peek()?.length ?? 0) - 1, mayMove = data.move && page.may(name);
      return [
        ...mayMove && place > 0 ? [{ id: "up", icon: "arrow-up", label: words.up, onPress: ({ event }: From) => page.move(name, place, place - 1, event) }] : [],
        ...mayMove && place < last ? [{ id: "down", icon: "arrow-down", label: words.down, onPress: ({ event }: From) => page.move(name, place, place + 1, event) }] : [],
        ...row.remove ? [{ id: "remove", icon: "x", label: pair(row.remove.name), onPress: ({ event }: From) => page.remove(name, row, event) }] : [],
      ];
    };
    const spotPlan = (rows: readonly Row[], row: Row, to: Spot): { readonly from: number; readonly target: number; readonly label: Words } | { readonly refused: Words } => {
      if (!page.writable || !page.may(name)) {
        const why = page.whyNot(name);
        return { refused: why ? pair(why) : words.cannotMove };
      }
      const from = rows.findIndex(one => one.key === row.key);
      if (from < 0 || to.at !== "between") return { refused: words.cannotMove };
      const insert = to.before !== null ? rows.findIndex(one => one.key === to.before) : to.after !== null ? rows.findIndex(one => one.key === to.after) + 1 : rows.length;
      if (insert < 0) return { refused: words.cannotMove };
      const target = from < insert ? insert - 1 : insert;
      if (target === from || target < 0 || target >= rows.length) return { refused: words.samePlace };
      if (!rows.some(one => one.rank === undefined) && rankIn(rows as readonly (Row & { readonly rank: string })[], from, target) === null) return { refused: pair(noRoom) };
      const ref = to.before !== null ? rows.find(one => one.key === to.before) : to.after !== null ? rows.find(one => one.key === to.after) : undefined;
      return { from, target, label: ref ? fill(to.before !== null ? words.moveBefore : words.moveAfter, { title: asWritten(ref.title) }) : words.up };
    };
    const moves: Moves<Row> | undefined = data.move ? {
      stamp: row => row.item?.revision ?? row.key,
      means: (row, to): Verdict => {
        const plan = spotPlan(page.rows[name]!.peek() ?? [], row, to);
        return "refused" in plan ? plan : plan.label;
      },
      onMove: (row, to, event) => {
        const plan = spotPlan(page.rows[name]!.peek() ?? [], row, to);
        return "refused" in plan ? false : page.move(name, plan.from, plan.target, event);
      },
    } : undefined;
    found = {
      label: pair(data.name), place: `detail.${page.data.kind}.${name}`, id: row => row.key, name: row => row.title, done: row => row.over === true, empty: pair(data.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), actions, ...(moves && { moves }),
      facts: [{ id: "under", name: words.facts, width: 168, end: true, draw: ({ under }) => {
        if (!under) return null;
        const value = under.with?.["day"];
        return under.of === "due" && typeof value === "object" && "day" in value ? h(Time, { at: value.day, as: "list" }) : this.lineWords(under, { listed: true });
      } }],
      sign: row => {
        const mark = row.mark && h(StateMark, { state: row.mark, words: "hidden" }), step = row.tick?.step;
        return step && page.writable ? h(UnfoldingAction, { icon: row.tick!.done ? "circle-check" : "circle", sign: mark, words: "icon", label: pair(step.name), onPress: (from: From) => this.take(step, from) }) : mark;
      },
      after: row => {
        const key = row.item?.key ?? row.to, proof = key ? this.proofOfItem(key) : null;
        return proof && needsUnprovenSign(proof) ? h(ProofMark, { key: "proof", proof, mode: "icon" }) : null;
      },
      onOpen: (row, beside) => row.item ? this.go(row.item.key, beside) : row.to ? this.go(row.to, beside) : row.path && this.screen.ui.notes?.show(row.path, undefined, beside ? { fresh: true } : undefined),
    };
    this.#lists.set(name, found);
    return found;
  }
  add(part: Part, close: CloseSlip): Child {
    const { page } = this, { data, name } = part, can = data.add as { readonly typed?: unknown; readonly chosen?: unknown; readonly notes?: unknown }, slot = `add:${name}`;
    if (can.notes) {
      const info = part.code?.notes?.(page.key, page.stay);
      return notes({
        label: data.add!.name,
        linked: info?.linked ?? (() => (page.rows[name]?.peek() ?? []).flatMap(row => row.path ? [row.path] : [])),
        ...(info?.archived && { archived: info.archived }),
        ...(info?.most !== undefined && { most: info.most }),
        onApply: (paths, event) => page.add(name, { paths }, event),
      }, close);
    }
    if (can.chosen && !can.typed) {
      return h(Opened, {
        hold: life => {
          const picked = state<readonly Seen[]>([]), held = this.hold(name);
          let lastEvent: Event | undefined, committing = false;
          const commit = async (event?: Event) => {
            const all = picked.peek();
            if (!all.length || committing) return;
            committing = true;
            try { await page.add(name, { all }, event ?? lastEvent); }
            finally { committing = false; picked.value = []; }
          };
          if (close.hold) life.own(close.hold((_go, why, event) => {
            if (why !== "outside" || !picked.peek().length) return false;
            void commit(event).then(() => close());
            return true;
          }));
          return Object.assign(held, { picked, commit, touch: (event?: Event) => { if (event) lastEvent = event; } });
        },
        draw: raw => {
          const bag = raw as Held & { readonly picked: State<readonly Seen[]>; commit(event?: Event): Promise<void>; touch(event?: Event): void };
          return this.picks(
            name,
            pair(data.add!.name),
            () => page.choices(name),
            () => bag.picked.value,
            (value, had, event) => {
              bag.touch(event);
              const seen = value as Seen;
              bag.picked.value = had ? bag.picked.peek().filter(one => one.key !== seen.key) : [...bag.picked.peek(), seen];
              return true;
            },
            close,
            { multiple: true, onDone: () => { void bag.commit().then(() => close()); } },
          );
        },
      });
    }
    const inner = (seen?: { draft: DraftTarget | null }) => this.picks(name, pair(data.add!.name), () => can.chosen ? page.choices(name) : [], () => [], (value, _had, event) => page.add(name, { all: [value as Seen] }, event), close, { multiple: true, ...(seen && { seen }), ...(can.typed ? { make: (typed, event, key) => page.add(name, { words: typed, ...(key && { key }) }, event) } : {}) });
    if (!can.typed) return inner();
    return h(Opened, {
      hold: () => this.holdSlip(name, slot, "part"),
      onLeave: () => this.leaveSlip(slot),
      draw: held => this.captureSlip(slot, null, "", true, inner(held), this.asked[name], held),
    });
  }
  #targetPart() {
    void this.screen.desk.atTurn.value;
    return this.screen.desk.at.value?.split("/")[0]?.replace(/^add:/, "");
  }
  mark(name: string): Child {
    return h(Native, { key: "mark", mount: (element: HTMLElement, life: Life) => {
      element.dataset["part"] = name;
      element.dataset["orbitPart"] = name;
      life.effect(() => {
        if (this.#targetPart() === name) element.scrollIntoView({ block: "center" });
      });
    } });
  }
  /** What a word of the folded line says about its part. */
  says({ name, data }: Part): Words {
    if (this.restoredDraft(`add:${name}`) || this.restoredDraft(splitSlot(name))) return fill(words.draftFold, { name: pair(data.name) });
    const all = this.page.rows[name]?.value ?? [], own = this.page.says[name]?.value;
    if (own || !this.page.rows[name]) return pair(own ?? data.name);
    const active = data.waits ? all.filter(row => row.mark !== "canceled") : all;
    const n = active.length, done = active.filter(row => row.over).length;
    const said = !n ? pair(data.name) : data.says ? fill(pair(n === 1 ? data.says.one : data.says.many), { n }) : fill(words.counted, { name: pair(data.name), n });
    return done ? fill(done === n ? words.allDone : words.done, { says: said, done }) : said;
  }
  #privacy(shown: ReturnType<typeof shownOf>): Child {
    if (this.workspace !== "team" || !shown) return null;
    if (shown.private) return sentence(pair(privateWords.stays), {}, "side");
    if (!shown.privateCopy) return null;
    return [
      sentence(pair(privateWords.cannotMake), {}, "side"),
      h(ActionRow, { key: "private-copy", label: pair(privateWords.onlyForMe) }, h(Button, {
        icon: "lock", label: pair(privateWords.copy),
        onPress: async ({ event }: From) => {
          const created = await this.page.copyPrivate(event);
          if (created) {
            toast(this.screen.ui.here, { key: "detail.private-copy", text: pair(privateWords.copied) });
            await this.go(created);
          }
        },
      })),
    ];
  }
  countOf(part: Part): string | number | undefined {
    const { page } = this, { name, data } = part;
    if (page.rows[name]) {
      const all = page.rows[name]?.value ?? [];
      if (data.waits) {
        const active = all.filter(row => row.mark !== "canceled");
        const n = active.length, done = active.filter(row => row.over).length;
        return n > 0 ? `${done}/${n}` : undefined;
      }
      return all.length > 0 ? all.length : undefined;
    }
    const own = page.counts[name]?.value;
    return own !== undefined && own !== null && own !== "" ? own : undefined;
  }
  #addableFor(group: { readonly id: string; readonly grouped: boolean; readonly parts: readonly Part[] }): readonly Part[] {
    const { page } = this;
    if (!group.grouped) {
      const only = group.parts[0]!;
      return only.data.as === "rows" && only.data.add && page.may(only.name) ? [only] : [];
    }
    return page.parts.filter(part => part.data.tab?.id === group.id && (!part.data.for || part.data.for === this.workspace) && part.data.as === "rows" && Boolean(part.data.add) && page.may(part.name) && this.offers(part.name, page.parts));
  }
  #tabAdd(addable: readonly Part[], key: string, atEnd = false): Child {
    if (!addable.length) return null;
    const button = (label: Words, onPress: (from: From) => unknown, icon = "plus") => {
      const props = { key: `${key}:${icon}`, icon, label, onPress };
      return atEnd ? h(UnfoldingAction, { ...props, toward: "start" }) : h(Button, props);
    };
    if (addable.length === 1) {
      const only = addable[0]!, split = only.code?.split, item = this.page.item;
      return [
        split && item && this.page.stay.may(split.act(item, []).by).yes && button(pair(split.name), from => this.#split(only.name, split, from), "list-tree"),
        button(pair(only.data.add!.name), popover({ title: pair(only.data.add!.name), head: "heard", draw: close => this.add(only, close) })),
      ];
    }
    return button(words.add, menu(() => addable.map(one => ({ id: `detail.tab-add.${one.name}`, label: pair(one.data.add!.name), onPress: (from: From) => popover({ title: pair(one.data.add!.name), head: "heard", draw: close => this.add(one, close) })(from) }))));
  }
  folds(attached?: ReadonlySet<string>, firstVisible = true): readonly Fold[] {
    const { page } = this, shown = shownOf(page.now.value), { folded, advanced } = this.arranged.value, facts = this.settled(this.arranged.value.facts).rest;
    const rawLines = shown?.lines ?? [];
    const visibleLines = attached ? rawLines.filter(line => !line.of || !attached.has(line.of)) : rawLines;
    const lines = visibleLines.slice(firstVisible ? 1 : 0), n = facts.length + lines.length;
    type Group = { readonly id: string; readonly name: Words; readonly order: number; readonly grouped: boolean; readonly parts: Part[] };
    const groups: Group[] = [], byTab = new Map<string, Group>();
    for (const name of folded) {
      const part = page.parts.find(one => one.name === name)!;
      if (part.data.tab) {
        let group = byTab.get(part.data.tab.id);
        if (!group) {
          group = { id: part.data.tab.id, name: pair(part.data.tab.name), order: part.data.tab.order ?? part.data.order, grouped: true, parts: [] };
          byTab.set(part.data.tab.id, group);
          groups.push(group);
        }
        group.parts.push(part);
      } else {
        groups.push({ id: part.name, name: pair(part.data.name), order: part.data.order, grouped: false, parts: [part] });
      }
    }
    groups.sort((a, b) => a.order - b.order);
    const hasPrivacy = this.workspace === "team" && Boolean(shown?.private || shown?.privateCopy);
    const hasFacts = n + advanced.length > 0 || hasPrivacy;
    const inlineAdd = !this.isPhone() && (groups.length + (hasFacts ? 1 : 0)) <= 1;
    const all: Fold[] = groups.map(group => {
      const addable = this.#addableFor(group);
      const end = !inlineAdd && addable.length > 0 ? () => this.#tabAdd(addable, `end:${group.id}`, true) : undefined;
      if (!group.grouped) {
        const only = group.parts[0]!;
        const count = this.countOf(only);
        return {
          id: group.id, name: group.name, says: this.says(only), ...(count !== undefined && { count }), ...(end && { end }),
          waits: only.data.waits && (page.rows[only.name]?.value ?? []).some(row => row.tick && !row.tick.done),
          draw: () => this.part(only, inlineAdd),
        };
      }
      const total = group.parts.reduce((sum, part) => sum + (page.rows[part.name]?.value?.length ?? (Number(this.countOf(part)) || 0)), 0);
      const told = group.parts.map(part => this.says(part)).filter(([, en], at) => en !== group.parts[at]!.data.name.en);
      const says: Words = told.length ? [told.map(one => one[0]).join("，"), told.map(one => one[1]).join(", ")] : group.name;
      return {
        id: group.id, name: group.name, says, ...(total > 0 && { count: total }), ...(end && { end }),
        waits: group.parts.some(part => part.data.waits && (page.rows[part.name]?.value ?? []).some(row => row.tick && !row.tick.done)),
        draw: () => [
          ...group.parts.flatMap(part => [group.parts.length > 1 && sentence(pair(part.data.name), {}, "side"), this.part(part, false)]),
          inlineAdd && addable.length > 0 && h(ActionRow, { key: "add", label: group.name }, this.#tabAdd(addable, "add")),
        ],
      };
    });
    if (hasFacts) {
      all.push({
        id: "facts", name: words.advanced, ...(n > 0 && { count: n }),
        says: n > 1 ? fill(words.more, { n }) : n ? words.oneMore : words.advanced,
        draw: () => [...lines.map((line, at) => this.line(line, at + 1)), this.facts(facts), this.facts(advanced, words.advanced), this.#privacy(shown)],
      });
    }
    return all;
  }
  #split(name: string, split: SplitPart, from: From) {
    const { page } = this, slot = splitSlot(name), source = page.text(split.field);
    const titleHint: Words = ["每行一个子任务标题", "One subtask title per line"];
    const choices = split.steps(source?.text ?? "").map(item => ({ item, checked: state(false) }));
    return popover({ title: pair(split.name), draw: close => h(Opened, {
      hold: life => {
        const held = this.holdSlip(name, slot, "split");
        let previous = held.typed.peek();
        life.effect(() => {
          const raw = held.typed.value;
          if (previous === raw) return;
          previous = raw;
          held.draft = this.recordDraft(slot, raw, null, held.draft);
        });
        return held;
      },
      onLeave: () => this.leaveSlip(slot, name),
      draw: held => {
        const titles = held.typed.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const selected = choices.filter(one => one.checked.value).map(one => one.item);
        const into = [...selected, ...titles.map(title => ({ title }))];
        const count = into.length;
        const blocked: Words | undefined = !count ? ["请填写标题或选择清单中的步骤。", "Enter a title or choose a checklist step."]
          : count > split.limit ? fill(["一次最多创建 {n} 个子任务。", "Create up to {n} subtasks at a time."], { n: split.limit })
          : selected.length && (source?.revision !== held.seen?.revision || this.hasDraft(split.field))
            ? ["请先保存任务说明，再重新选择步骤。", "Save the description first, then select the steps again."] : undefined;
        const save = async ({ event }: From) => {
          const target = held.draft, seen = held.seen;
          await this.drafts.settle();
          if (!seen || target !== held.draft) return;
          const draft = this.drafts.get(slot);
          if (target && target.text !== draft?.text) { held.problem.value = words.notSaved; return; }
          const key = target ? draft?.sending ?? undefined : undefined;
          await this.apply(name, () => page.split(name, split, seen, into, event, key), held, () => {
            this.drafts.clear(slot, target);
            close();
          });
        };
        return [
          h(WritingField, { value: held.typed, label: titleHint, placeholder: titleHint, place: "slip", first: true }),
          choices.length > 0 && sentence(["选中的步骤将从任务说明移到子任务中。", "Selected steps move from the description to Subtasks."], {}, "side"),
          ...choices.map(({ item, checked }) => h(Checkbox, { key: item.step, label: asWritten(item.title), checked })),
          held.problem.value && h(AlertBar, { tone: "warn", text: held.problem.value }),
          h(ActionRow, { label: pair(split.name), end: h(Button, {
            label: !count ? ["创建子任务", "Create subtasks"] : count === 1 ? ["创建 1 个子任务", "Create 1 subtask"] : fill(["创建 {n} 个子任务", "Create {n} subtasks"], { n: count }),
            tone: "main", blocked, onPress: save,
          }) }, h(Button, { label: ["取消", "Cancel"], onPress: () => close() })),
        ];
      },
    }) })(from);
  }
  part(part: Part, showAdd = true): Child {
    const { page, screen } = this, { name, data, code } = part;
    if (data.as === "text") return page.text(name)?.text || this.hasDraft(name) || page.may(name) && page.data.fields[name]?.shown !== "set" ? this.written(name, "long") : undefined;
    if (data.as === "own") {
      const at = this.editing() === name ? `${name}/edit` : screen.desk.at.value, here = at === name || at?.startsWith(`${name}/`) ? at : null;
      const turn = here ? screen.desk.atTurn.value : 0;
      const load = async () => {
        const loaded = code ?? await part.load?.();
        if (!loaded?.draw) throw new Error(`Missing draw for part ${name}`);
        return loaded.draw;
      };
      return [
        this.mark(name),
        h(Contribution, {
          key: here ? `${name}:${here}:${turn}` : name,
          of: { module: part.module ?? page.data.kind, load },
          ui: screen.ui,
          input: name === history.id ? this : { item: page.key, at: here },
          cause: words.failed,
          density: "inline",
          onClose: () => { screen.close(); },
        }),
      ];
    }
    const pendingSplit = code?.split && page.may(name) && this.restoredDraft(splitSlot(name));
    const pendingAdd = data.add?.typed && page.may(name) ? this.restoredDraft(`add:${name}`) : undefined, rows = page.rows[name]!.value ?? [], whole = page.wholes[name]!.value, adds = showAdd && data.add && page.may(name) && this.main() !== part ? data.add : null;
    return [
      this.mark(name), pendingAdd && sentence(words.draftAddActs, {
        field: pair(data.add!.name),
        text: asWritten(pendingAdd.text),
        add: h(Button, { label: words.add, onPress: async ({ event }: From) => { if (await page.add(name, { words: pendingAdd.text, ...(pendingAdd.sending && { key: pendingAdd.sending }) }, event)) this.drafts.clear(`add:${name}`, pendingAdd); } }),
        discard: h(Button, { label: words.discard, onPress: () => { this.drafts.clear(`add:${name}`, pendingAdd); } }),
      }, "side"),
      (rows.length > 0 || data.place === "folded" && !adds) && list({ ...this.rows(part), rows }),
      pendingSplit && sentence(words.draftHereOnly, {
        text: asWritten(pendingSplit.text),
        discard: h(Button, { label: words.discard, onPress: () => this.drafts.clear(splitSlot(name), pendingSplit) }),
      }, "side"),
      (adds || whole) && h(ActionRow, { key: "add", label: pair(data.name) },
        adds && this.#tabAdd([part], "add"),
        whole && h(Button, { key: "whole", label: pair(whole.name), onPress: () => this.leaveFor(whole) })),
    ];
  }

  keptAfterDelete(now: ItemNow): Child {
    if (now.fate !== "here") return null;
    const kept = now.open.find((one): one is Extract<Open, { readonly is: "deleted-unseen" }> => one.is === "deleted-unseen");
    if (!kept) return null;
    const del = now.steps.find(step => step.id === "delete");
    const who = this.credits(kept.wrote) ? authorLabel(this.#author(kept.wrote)) : words.unknownOrigin, at = writtenAt(kept.wrote);
    return h(KeptAfterDelete, {
      key: `deleted-unseen:${kept.wrote.act}`,
      who,
      ...(at && { at }),
      ...(del && { onDelete: (from: From) => this.take(del, from, false) }),
    });
  }

  readonly arranged = derived(() => {
    if (this.otherAccount) return arrangedOf(this.page, undefined, undefined, this.#begun.value);
    const typing = `add:${this.#typing.value}`;
    return arrangedOf(this.page, new Map([...this.drafts.entries.value].filter(([slot]) => slot !== typing)), this.focusedRestored.value, this.#begun.value);
  });
  /** The part that is being changed, until the person says that he is done. */
  editing(): string | undefined { const { centre, folded } = this.arranged.value; return this.page.parts.find(({ name, data }) => data.edit && this.#begun.value.has(name) && this.page.may(name) && [...centre, ...folded].includes(name))?.name; }
  finish(name: string): void { this.#begun.value = new Set([...this.#begun.peek()].filter(one => one !== name)); }
  body(): Child {
    const { page } = this, now = page.now.value, shown = shownOf(now);
    if (!now) return sentence(words.loading, {});
    if (!shown) return h(AlertBar, { text: now.fate === "on-its-way" ? words.away : words.unknown });
    const { words: said, centre, facts, add } = this.arranged.value, main = this.main(), editing = this.editing(), sign = h(StateMark, { state: shown.state.mark, words: "none" });
    const stateProp: Property = !shown.state.whole && this.states().length
      ? { id: "state", name: words.state, value: pair(shown.state.words), sign, change: { turn: menu(() => this.states()) as never } }
      : { id: "state", name: words.state, quiet: false, draw: h(StateMark, { state: shown.state.mark, label: pair(shown.state.words) }) };
    const extraProps: readonly Property[] = this.workspace === "team" && shown.private
      ? [{ id: "private", name: pair(privateWords.onlyForMe), quiet: false, draw: h(Chip, { key: "private", icon: "lock", label: pair(privateWords.onlyForMe) }) }]
      : [];
    const adding = now.fate === "here" ? this.adds(add, page.parts, (part, close) => this.add(part, close), this.moves(false)) : undefined;
    const { child: factsRow, attached } = this.factRow(said, stateProp, this.whereProp(), now.fate === "deleted" ? [] : shown.lines, line => this.lineWords(line), extraProps, this.settled(facts).row, adding);
    const unattached = shown.lines.filter(line => !line.of || !attached.has(line.of));
    const proof = this.proof(), proofLine = proof && h(ProofMark, { key: "proof", proof, mode: "line", onInspect: (one: KeyText) => this.inspectDevice(one) });
    const waiting = !this.otherAccount && page.waitingForChanges;
    const folds = this.folds(attached, !waiting), typing = main && this.#typing.value === main.name;
    const steps = page.question.value || editing || typing ? {} : this.steps(folds.length > 0);
    const hiddenDrafts = this.otherAccount && (this.drafts.entries.value.size > 0 || page.writing);
    return [
      hiddenDrafts && h(AlertBar, { key: "account-switched", tone: "warn", text: words.accountSwitched }),
      factsRow,
      proofLine,
      now.fate === "deleted" ? this.gone(now) : waiting ? this.waiting(waiting) : unattached.slice(0, 1).map((line, at) => this.line(line, at)),
      this.keptAfterDelete(now),
      this.rivals(),
      this.troubles(),
      ...centre.map(name => this.part(page.parts.find(part => part.name === name)!)),
      h(Native, { key: "rest-tune", mount: (el: HTMLElement) => {
        el.hidden = true;
        const at = el.nextElementSibling?.classList.contains("orbit-disclosure") ? el.nextElementSibling as HTMLElement : el.parentElement?.querySelector<HTMLElement>(".orbit-disclosure");
        at?.style.setProperty("--orbit-here", "var(--orbit-ink)");
        at?.style.setProperty("--orbit-side", "var(--orbit-text)");
        at?.querySelector<HTMLElement>(".orbit-disclosure-line")?.style.setProperty("--orbit-soft", "var(--orbit-ink)");
        for (const row of el.parentElement?.querySelectorAll<HTMLElement>(":scope > .orbit-action-row") ?? []) row.style.setProperty("--orbit-soft", "var(--orbit-ink)");
      } }),
      h(Disclosure, { key: "rest", label: words.rest, place: `detail.${page.data.kind}`, as: "tabs", folds, open: this.#unfolded, ...(steps.end && { end: steps.end }) }),
      page.report.value && this.line(page.report.value, -1),
      page.question.value ? this.question() : editing ? h(ActionRow, { key: "editing", label: words.doable }, h(Button, { tone: "main", icon: "check", label: words.edited, onPress: () => { this.finish(editing); } })) : typing ? this.typing(main) : steps.row,
    ];
  }
  waiting(revision: Revision): Child {
    const { page } = this, label = ["不再等待", "Stop waiting"] as const;
    const onPress = confirm(() => ({
      title: ["不再等待缺失的修改？", "Stop waiting for the missing changes?"],
      says: ["仅当那台设备再也无法同步时，才选择不再等待。所有设备都会跳过缺失的修改，显示后续修改。此条目仍会标为不完整。", "Only do this if the device will never sync again. All devices will show later changes without the missing ones. This item will stay marked incomplete."],
      act: {
        label, onPress: ({ event }: From) => page.stopWaiting(revision, event),
        ...((this.otherAccount || page.waitingForChanges !== revision) && { blocked: ["此条目已变化，请重新查看。", "This item has changed. Check it again."] as const }),
      },
    }));
    return h(AlertBar, { key: "waiting", tone: "warn", text: ["有修改尚未到达，请先让另一台设备完成同步。", "An earlier change hasn’t arrived. Let the other device sync first."], exits: [{ label, onPress }] });
  }
  gone({ lines: [line], steps: [step] }: Extract<ItemNow, { readonly fate: "deleted" }>): Child {
    return h(AlertBar, { key: "deleted", tone: "warn", text: line ? this.lineWords(line) : words.deleted, ...(step && !this.page.question.value && { exits: [{ label: pair(step.name), onPress: (from: From) => this.take(step, from) }] as const }) });
  }
}
