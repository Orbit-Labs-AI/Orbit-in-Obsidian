import { history, placesOf, unitOf, type Choice, type ItemNow, type Line, type Row, type Seen, type Step, type Text, type Values, type Workspace } from "../../contracts/detail.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { Repeat, StoredRepeat } from "../../contracts/repeat.ts";
import { repeatWords } from "../../shared/days/repeat.ts";
import type { Day, Key, Name, Stamp, Type } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorInput } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import {
  ActionRow, AlertBar, asWritten, Button, component, dateSlip, derived, Disclosure, EditableWord, fill, formatDay, h, ItemLink, lastPress, list, menu, Native, PickerList, PlainField, popover, PropertyList, s, Segmented, sentence, state, StateMark, UnfoldingAction,
  type Child, type Fold, type Form, type From, type Life, type Line as MenuLine, type Opened as Unfolded, type PickerOption, type Property, type State, type ToolbarAction, type Words,
} from "../../ui/index.ts";
import { RepeatEditor } from "./repeat.ts";
import { Blank } from "./blank.ts";
import { Page, shownOf, type Part, type Rival, type Saved, type Version } from "./page.ts";
import { arrange, controlOf, hasValue, nameOfField, takesNull, ticked } from "./rules.ts";
import type { Screen } from "./screen.ts";

type Empty = Record<string, never>;
export type DetailForm = Form<Empty>;

export const pair = ({ zh, en }: Name): Words => [zh, en];
/** One of several choices, or a day such as Today, as it stands in the middle of a sentence. */
const inside = (words: Words | undefined): Words | undefined => words && [words[0], /^(?:[A-Z][a-z]+$|(?:Today|Tomorrow|Yesterday)\b)/.test(words[1]) ? words[1][0]!.toLowerCase() + words[1].slice(1) : words[1]];
const both = (make: (language: "zh" | "en") => string): Words => [make("zh"), make("en")];
export const momentOf = (at: string): Words => {
  const time = new Date(at);
  return both(language => `${formatDay(localDay(at) as Day, language)} ${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`);
};
const idOf = (value: unknown): string => typeof value === "string" ? value : value && typeof value === "object" && "key" in value ? String(value.key) : JSON.stringify(value ?? "");
const text = (value: unknown): string => value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);

const words = {
  state: ["状态", "State"], add: ["添加", "Add"], all: ["全部操作", "All actions"], doable: ["可以做的事", "What can be done"], facts: ["信息", "Facts"],
  refused: ["{field}没有改：{reason}", "{field} was not changed: {reason}"], stepRefused: ["没有完成：{reason}", "It was not done: {reason}"], close: ["知道了", "Understood"],
  loading: ["正在打开…", "Opening…"], away: ["它还没到这台设备。连上同步后会自己出现。", "It isn’t on this device yet. It appears by itself once this device has synced."], unknown: ["找不到这一条。它可能已经删除，或者你看不到它。", "This can’t be found. It may have been deleted, or you may not be able to see it."],
  deleted: ["它已经删除，这里是它最后的内容。", "It has been deleted; this is what it said last."], failed: ["这一部分没能显示。", "This part could not be shown."],
  anyway: ["仍改成“{value}”", "Change it to {value}"], clearAnyway: ["仍然清空", "Clear it"],
  withWords: ["{name}，并写几句…", "{name} with a few words…"], gone: ["现在不能这样做了，因为它的状态已经变化。", "This can’t be done any more, because its state has changed."], moved: ["这一行已经变了，请再看一次。", "This line has changed. Look at it again."],
  done: ["{says}，完成 {done} 个", "{says}, {done} done"], allDone: ["{says}，都完成了", "{says}, all done"], counted: ["{name} {n}", "{name} {n}"], more: ["另 {n} 项信息", "{n} more facts"], oneMore: ["另 1 项信息", "1 more fact"], rest: ["其余内容", "Everything else"], up: ["上移", "Move up"], down: ["下移", "Move down"], next: ["下一条", "Next"], previous: ["上一条", "Previous"], nothing: ["还没有", "Nothing yet"],
  advanced: ["谁可以修改，以及平常用不到的内容。", "Who may change it, and what is rarely needed."], create: ["新建", "Create"], unfinished: ["“{title}”写到一半，还没有新建。", "{title} was begun and isn’t created yet."], untitled: ["没有标题的条目", "An item without a title"],
  goOn: ["接着写", "Go on with it"], discard: ["丢弃", "Throw it away"], elsewhere: ["归到别处", "Put it elsewhere"], belongs: ["归到项目或任务", "Put it in a project or task"], out: ["移出“{title}”", "Take it out of {title}"],
  unreadable: ["无法显示这个值。", "This value cannot be shown."],
  versions: ["{name}有两个版本：“{here}”（{mine}）和“{other}”（{theirs}）。", "{name} has two versions: {here} ({mine}) and {other} ({theirs})."], versionsLong: ["{name}有两个版本：这里显示的（{mine}）和下面的另一个（{theirs}）。", "{name} has two versions: the one shown here ({mine}) and the other one below ({theirs})."],
  versionsLabel: ["两个版本", "Two versions"], keep: ["保留这里的", "Keep the one here"], takeOther: ["换成另一个", "Take the other one"], otherVersion: ["{name}的另一个版本", "The other version of {name}"], wroteBy: ["{who}，{when}", "{who}, {when}"], unknownOrigin: ["未知", "unknown"], yes: ["是", "Yes"],
  clearDue: ["清除截止日期", "Clear due date"],
  notNumber: ["请输入有效数字。", "Enter a valid number."], range: ["请输入 {min} 到 {max} 之间的数字。", "Enter a number from {min} to {max}."], wholeRange: ["请输入 {min} 到 {max} 之间的整数。", "Enter a whole number from {min} to {max}."], tooSmall: ["不能小于 {min}。", "Must be at least {min}."], tooLarge: ["不能大于 {max}。", "Must be at most {max}."], notSaved: ["没有保存，请检查后再试。", "Not saved. Check the value and try again."],
} satisfies Record<string, Words>;

interface Held { readonly value: unknown; readonly typed: State<string>; readonly seen: Seen | null; readonly problem: State<Words | null> }
const Opened = component({
  id: "detail-opened", name: ["打开时的样子", "What stood there when it opened"], purpose: ["记住小窗打开时显示的值和版本，选择据此提交。", "Remembers the value and the version that a slip showed when it opened, for the choice that is made on it."],
  props: { hold: s.own<() => Held>(), draw: s.own<(held: Held) => Child>(), onLeave: s.optional(s.own<(held: Held) => void>()) }, words: {}, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const held = ui.props.peek().hold();
  ui.life.own(() => ui.props.peek().onLeave?.(held));
  return ({ draw }) => draw(held);
});
interface Source {
  readonly data: Page["data"];
  readonly key: string;
  values(): Values;
  seen(): Seen | null;
  change(name: string, value: unknown, event?: Event, seen?: Seen | null): unknown;
  may(name: string): boolean;
  mayMake(name: string): boolean;
  make(name: string, words: string, event?: Event, seen?: Seen | null): unknown;
  choices(name: string): readonly Choice[];
  nameOf(name: string, value: unknown): string;
  problem(name: string): { readonly says: Name; readonly changed: boolean } | null;
  forget(name: string): void;
}

abstract class View {
  readonly screen: Screen;
  readonly source: Source;
  readonly workspace: Workspace;
  readonly asked: Readonly<Record<string, State<string>>>;
  readonly openSlips = state<ReadonlySet<string>>(new Set());
  readonly life: Life;

  constructor(screen: Screen, source: Source, workspace: Workspace, life: Life, parts: readonly string[]) {
    this.screen = screen;
    this.source = source;
    this.workspace = workspace;
    this.life = life;
    const names = Object.keys(source.data.fields);
    this.asked = Object.fromEntries([...names, ...parts].map(name => [name, state("")]));
  }

  nameOf(name: string): Words { return pair(nameOfField(this.source.data.fields[name]!, this.workspace)); }
  said(name: string, value: unknown): Words | undefined {
    if (!hasValue(value)) return undefined;
    const field = this.source.data.fields[name]!, { type, unit } = field, control = controlOf(type);
    if (control === "repeat") return both(language => repeatWords(value as StoredRepeat, language, this.source.values()["due"] as string | null));
    if (control === "day") return both(language => formatDay(value as Day, language, { relative: !this.source.values()["closed"] && Boolean(field.write) }));
    if (control === "choice") return pair(this.options(type)[String(value)] ?? { zh: String(value), en: String(value) });
    if (control === "many") { const all = (value as readonly unknown[]).map(one => this.source.nameOf(name, one)); return [all.join("、"), all.join(", ")]; }
    if (control === "words") return [(value as readonly string[]).join("、"), (value as readonly string[]).join(", ")];
    if (typeof value === "number" && unit) { const each = unitOf(value, unit); return [`${value} ${each.zh}`, `${value} ${each.en}`]; }
    return asWritten(control === "one" ? this.source.nameOf(name, value) : typeof value === "string" && !["title", "text"].includes(field.in) ? this.source.nameOf(name, value) : String(value));
  }
  options(type: Type<any>): Readonly<Record<string, Name>> { return type.options ?? type.of?.options ?? {}; }
  commit(name: string, value: unknown, event?: Event, seen?: Seen | null) { return this.source.change(name, value, event, seen); }

  async apply(name: string, work: () => unknown, held: Held, done: () => void, onRefused?: () => void): Promise<boolean> {
    held.problem.value = null;
    const ok = await work();
    if (ok !== false) { done(); return true; }
    const found = this.source.problem(name);
    if (found?.changed) { done(); return false; }
    held.problem.value = found ? pair(found.says) : words.notSaved;
    onRefused?.();
    return false;
  }

  picks(name: string, label: Words, choices: () => readonly Choice[], chosen: () => readonly unknown[], pick: (value: unknown, had: boolean, event: Event) => unknown, close: () => void, more: { readonly multiple?: boolean; readonly make?: (words: string, event: Event) => unknown; readonly held?: Held } = {}): Child {
    const byId = new Map<string, unknown>(), options = (): readonly PickerOption[] => {
      const all = [...choices()], had = chosen().filter(value => !all.some(one => idOf(one.value) === idOf(value))).map(value => ({ value, title: this.source.nameOf(name, value) }) as Choice);
      return [...had, ...all].map(one => { byId.set(idOf(one.value), one.value); return { id: idOf(one.value), label: asWritten(one.title), ...(one.under && { note: asWritten(one.under) }), ...(one.mark && { state: one.mark }) }; });
    };
    const { make, held } = more, shut = () => { this.asked[name]!.value = ""; if (!more.multiple) close(); };
    return h(PickerList, { spec: {
      label, options, kind: "generic", workspace: this.workspace === "solo" ? "personal" : "team", wakeableOnly: false, multiple: more.multiple === true, showSearch: true, inline: false,
      query: this.asked[name]!, selectedIds: () => chosen().map(idOf), onClose: reason => { if (held && reason === "done") return; this.asked[name]!.value = ""; close(); },
      ...(make && { onCreate: (query: string, event: Event) => {
        if (!held) { void make(query, event); shut(); return; }
        void this.apply(name, () => make(query, event), held, shut, () => { this.asked[name]!.value = query; });
      } }),
      onSelect: (option: PickerOption, event: Event) => {
        const one = byId.get(option.id), had = chosen().some(each => idOf(each) === option.id);
        if (!held) { void pick(one, had, event); shut(); return; }
        void this.apply(name, () => pick(one, had, event), held, shut);
      },
    } });
  }

  hold(name: string): Held { const value = this.source.values()[name]; return { value, typed: state(text(value)), seen: this.source.seen(), problem: state<Words | null>(null) }; }
  opened(name: string, close: () => void): Child {
    const control = controlOf(this.source.data.fields[name]!.type);
    return h(Opened, {
      hold: () => { const next = new Set(this.openSlips.peek()); next.add(name); this.openSlips.value = next; return this.hold(name); },
      onLeave: held => { const next = new Set(this.openSlips.peek()); next.delete(name); this.openSlips.value = next; if (held.problem.peek()) this.source.forget(name); },
      draw: held => [this.control(name, close, held), control !== "number" && held.problem.value && h(AlertBar, { key: "problem", tone: "crit", text: held.problem.value })],
    });
  }
  control(name: string, close: () => void, held = this.hold(name)): Child {
    const field = this.source.data.fields[name]!, { type, unit } = field, label = this.nameOf(name), control = controlOf(type), value = () => this.source.values()[name];
    if (control === "choice") return h(Segmented, { label, along: "column", value: held.typed, options: Object.entries(this.options(type)).map(([id, one]) => ({ id, label: pair(one) })), onPick: (id: string, event: Event) => { void this.apply(name, () => this.commit(name, id, event, held.seen), held, close); } });
    if (control === "repeat") return h(RepeatEditor, {
      saved: (held.value ?? null) as StoredRepeat | null, due: (this.source.values()["due"] ?? null) as string | null,
      save: (repeat: Repeat | null, event: Event) => { void this.apply(name, () => this.commit(name, repeat, event, held.seen), held, close); },
    });
    if (control === "day") return dateSlip({ label, value: String(held.value ?? ""), onCommit: day => { void this.apply(name, () => this.commit(name, day || null, undefined, held.seen), held, close); }, onClose: reason => { if (reason !== "done") close(); } });
    if (control === "one" || control === "line") return this.picks(name, label, () => this.source.choices(name), () => hasValue(held.value) ? [held.value] : [], (one, had, event) => this.commit(name, had ? null : one, event, held.seen), close,
      { held, ...(this.source.mayMake(name) && { make: (words, event) => this.source.make(name, words, event, held.seen) }) });
    if (control === "many" || control === "words") {
      return this.picks(name, label, () => this.source.choices(name), () => (value() as readonly unknown[] | undefined) ?? [], (one, had, event) => this.commit(name, had ? { remove: [one] } : { add: [one] }, event), close,
        { multiple: true, held, ...(control === "words" && { make: (words: string, event: Event) => this.commit(name, { add: [words] }, event) }) });
    }
    const schema = (type.of?.json ?? type.json) as { readonly minimum?: number; readonly maximum?: number; readonly type?: string };
    const min = typeof schema.minimum === "number" ? schema.minimum : 0, max = typeof schema.maximum === "number" ? schema.maximum : undefined, whole = schema.type === "integer";
    const validate = (raw: string): Words | undefined => {
      if (!raw.trim()) return undefined;
      const num = Number(raw);
      if (!Number.isFinite(num) || (whole && !Number.isSafeInteger(num))) return max !== undefined ? fill(whole ? words.wholeRange : words.range, { min, max }) : words.notNumber;
      if (num < min || (max !== undefined && num > max)) return max !== undefined ? fill(whole ? words.wholeRange : words.range, { min, max }) : num < min ? fill(words.tooSmall, { min }) : fill(words.tooLarge, { max: max! });
      return undefined;
    };
    return h(PlainField, {
      label, value: held.typed, kind: "number", place: "slip", min, ...(max !== undefined && { max }), ...(unit && { unit: pair(unit.many), unitOne: pair(unit.one) }), validate, first: true,
      onCommit: async (entered: string) => {
        const ok = await this.apply(name, () => this.commit(name, entered.trim() ? Number(entered) : null, undefined, held.seen), held, close);
        const err = held.problem.peek();
        if (!ok && err) throw { says: { zh: err[0], en: err[1] } };
      },
    });
  }

  word(name: string): Child | Words {
    const field = this.source.data.fields[name]!, value = this.said(name, this.source.values()[name]), said = ["choice", "day"].includes(controlOf(field.type)) ? inside(value) : value, missing = pair(field.empty ?? nameOfField(field, this.workspace));
    if (!field.write || !this.source.may(name)) return said ?? missing;
    return h(EditableWord, { name: this.nameOf(name), ...(said && { value: said }), missing, change: { slip: (close: () => void) => this.opened(name, close) } });
  }
  sentence(words: Name, stateWord: Child | Words, where?: Child | Words): Child {
    return sentence(pair(words), Object.fromEntries(placesOf(words.en).map(place => [place, place === "state" ? stateWord : place === "where" ? where : this.word(place)])) as never);
  }
  facts(names: readonly string[], label: Words = words.facts): Child {
    const values = this.source.values(), properties = names.map((name): Property => {
      const field = this.source.data.fields[name]!, said = this.said(name, values[name]);
      return field.write && this.source.may(name) ? { id: name, name: this.nameOf(name), ...(said && { value: said }), missing: pair(field.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), change: { slip: close => this.opened(name, close) } }
        : { id: name, name: this.nameOf(name), draw: said ?? (field.empty ? pair(field.empty) : words.nothing) };
    });
    return names.length > 0 && h(PropertyList, { label, properties });
  }
  adds(names: readonly string[], parts: readonly Part[], add: (part: Part, close: () => void) => Child, more: readonly MenuLine[] = []): Child {
    return names.length + more.length > 0 && h(Button, { key: "add", icon: "plus", label: this.source.data.addLabel ? pair(this.source.data.addLabel) : words.add, onPress: menu(() => [...names.filter(name => this.offers(name, parts)).map(name => {
      const part = this.source.data.fields[name] && this.source.data.fields[name].in !== "rows" ? undefined : parts.find(one => one.name === name), label = part?.data.add ? pair(part.data.name) : this.nameOf(name);
      return { id: `detail.${name}`, label, onPress: (from: From) => popover({ title: label, head: "heard", draw: close => part ? add(part, close) : this.opened(name, close) })(from) };
    }), ...more]) });
  }
  offers(name: string, parts: readonly Part[]): boolean {
    const field = this.source.data.fields[name], add = parts.find(part => part.name === name)?.data.add;
    if (add?.typed || !add && field && !["one", "many", "line"].includes(controlOf(field.type)) || field && this.source.mayMake(name)) return true;
    return this.source.choices(name).length > 0;
  }
  draft(field: string): readonly [string, ...string[]] { const { stay } = this.screen.desk.ports; return ["detail", stay.me, stay.workspace.name, this.source.key, field]; }
}

function arrangedOf(page: Page) {
  const values = shownOf(page.now.value)?.values ?? {}, filled = new Set(page.parts.filter(part => page.rows[part.name] ? (page.rows[part.name]!.value?.length ?? 0) > 0 : part.data.as === "own" && page.says[part.name]?.value !== null).map(part => part.name));
  return arrange(page.data, Object.fromEntries(page.parts.map(part => [part.name, part.data])), values, filled, name => page.may(name), page.stay.workspace.kind, (shownOf(page.now.value)?.path.length ?? 0) > 0);
}

export class PageView extends View {
  readonly page: Page;
  readonly historyAt = state<{ act: string } | null>(null);
  readonly #unfolded = state<Unfolded>(undefined);
  readonly #lists = new Map<string, Omit<Parameters<typeof list<Row>>[0], "rows">>();
  readonly #identity = state<IdentityReads | undefined>(undefined);
  readonly #identityTick = state(0);
  form: DetailForm | null = null;

  constructor(screen: Screen, page: Page, life: Life) {
    const { stay } = page;
    super(screen, {
      data: page.data, key: page.key, values: () => shownOf(page.now.value)?.values ?? {}, seen: () => page.item, change: (name, value, event, seen) => page.change(name, value, event, seen ?? undefined), may: name => page.may(name), mayMake: name => page.mayMake(name), make: (name, words, event, seen) => page.make(name, words, event, seen ?? undefined),
      choices: name => page.choices(name), nameOf: (name, value) => { void this.#identityTick.value; void this.#identity.value; return page.code.nameOf(name, value, stay); },
      problem: name => { const found = page.troubles.peek().get(name); return found ? { says: found.says, changed: Boolean(found.wanted) } : null; }, forget: name => page.forget(name),
    }, stay.workspace.kind, life, page.parts.map(part => part.name));
    this.page = page;
    life.effect(() => { const name = screen.desk.at.value?.split("/")[0]; if (name && page.parts.some(part => part.name === name)) this.#unfolded.value = name; });
    if (typeof stay.items === "function") {
      life.own(stay.items(identityReads, items => {
        const item = items[0];
        if (!item) { this.#identity.value = undefined; return; }
        if (item.code) { this.#identity.value = item.code; return; }
        void item.load().then(code => { if (!life.ended) this.#identity.value = code; }, () => {});
      }));
    }
    if (typeof stay.on === "function") {
      stay.on(identityChanged, () => { this.#identityTick.value += 1; });
    }
  }

  /** Where it belongs, as a word of its sentence: the nearest thing above it, one press away. */
  where(): Child | Words | undefined {
    const step = shownOf(this.page.now.value)?.path.at(-1);
    if (!step) return undefined;
    const { title, item } = step;
    return item ? h(ItemLink, { title, to: "task", bare: true, onOpen: () => { this.go(item); } }) : [`“${title}”`, title];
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
    return at < 0 || trail!.among.length < 2 ? [] : [
      { id: "previous", icon: "chevron-up", label: words.previous, onPress: go(-1), ...(at === 0 && { blocked: words.nothing }) },
      { id: "next", icon: "chevron-down", label: words.next, onPress: go(1), ...(at === trail!.among.length - 1 && { blocked: words.nothing }) },
    ];
  }
  go(item: Key) { return this.screen.desk.open({ item }); }

  written(name: string, shape: "line" | "long"): Child {
    const { page, screen } = this, field = page.data.fields[name]!, base = page.text(name), label = this.nameOf(name), at = screen.say(label);
    const hint = field.in === "text" ? page.data.parts[name]?.empty : undefined, asked = hint && screen.say(pair(hint));
    if (!base) return sentence(words.loading, {}, "side");
    if (!field.write || !page.may(name)) return h(Native, { key: `${page.key}:${name}:${base.revision}`, mount: (element: HTMLElement, life: Life) => { screen.writing(life).show(element, { text: base.text, shape }); } });
    return h(Native, { key: `${page.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const kept = screen.writing(life).text(element, {
        shape, label: at, draft: this.draft(name), base, ...(asked && { hint: asked }),
        send: async (typed, { base: from }) => screen.sent(await page.save(name, typed, (from ?? base) as Text)),
        ...(shape === "long" && { onTick: async tick => {
          const now = page.text(name), next = now && ticked(now.text, tick);
          if (!next) return { failed: screen.say(words.moved) };
          const saved = await page.save(name, next, now);
          return "done" in saved ? { done: true, base: saved.base ?? { text: next, revision: now.revision } } : { failed: "failed" in saved ? screen.say(pair(saved.failed)) : screen.say(words.moved) };
        } }),
      });
      let last = base.revision;
      page.writes(kept);
      if (field.in === "title") { element.tabIndex = -1; element.setAttribute("data-first", ""); }
      life.effect(() => { page.now.value; const now = page.text(name); if (now && now.revision !== last) { last = now.revision; kept.changed(now); } });
    } });
  }

  authorName(input: AuthorInput): Words { return authorLabel(this.#author(input)); }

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
  wrote(stamp: Stamp | null): Words {
    if (!stamp) return words.nothing;
    const by = authorOf(stamp), at = writtenAt(stamp);
    const when = at ? momentOf(at) : null;
    if (!by) return this.workspace === "solo" ? (when ?? words.unknownOrigin) : (when ? fill(words.wroteBy, { who: words.unknownOrigin, when }) : words.unknownOrigin);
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
  rivals(): Child {
    const { page, screen } = this;
    return page.rivals.value.map(rival => {
      const { path, field, long, here, other } = rival, name = pair(rival.name), stamps = { name, mine: this.wrote(here.wrote), theirs: this.wrote(other.wrote) }, ready = !long || other.text !== undefined, key = `rival:${path}:${other.wrote.act}`;
      const first = this.version(rival, here), second = this.version(rival, other);
      const free = ready && (long || first !== words.unreadable && second !== words.unreadable) && (!page.data.fields[field]?.write || page.may(field)), settle = (take: "this" | "other") => ({ event }: From) => page.settle(rival, take, event);
      return [
        h(AlertBar, { key, tone: "warn", text: long ? fill(words.versionsLong, stamps) : fill(words.versions, { ...stamps, here: first, other: second }),
          ...(free && { exits: [{ label: words.keep, onPress: settle("this") }, { label: words.takeOther, onPress: settle("other") }] as const }) }),
        long && ready && h(Disclosure, { key: `${key}:text`, label: words.versionsLabel, place: "detail.version", folds: [{ id: "other", waits: true, says: fill(words.otherVersion, { name }), draw: () => h(Native, { mount: (element: HTMLElement, life: Life) => { screen.writing(life).show(element, { text: other.text!, shape: "long" }); } }) }] }),
      ];
    });
  }

  lineWords(line: Line, linked = false): Words {
    return fill(pair(line.words), Object.fromEntries(Object.entries(line.with ?? {}).flatMap(([name, one]) => typeof one === "object" && "item" in one ? [[name, linked ? [`{${name}}`, `{${name}}`] as const : one.title]] : [[name, typeof one !== "object" || "zh" in one ? one : "at" in one ? momentOf(one.at) : "day" in one ? inside(both(language => formatDay(one.day, language)))! : this.authorName(one)]])));
  }
  line(line: Line, at: number): Child {
    const read = line.read;
    if (read && this.page.parts.some(part => part.name === history.id)) return h(AlertBar, { key: `line:${at}`, text: this.lineWords(line), exits: [{
      label: ["阅读全文", "Read all"], onPress: () => { this.historyAt.value = { act: read }; this.#unfolded.value = history.id; },
    }] });
    const places = Object.fromEntries(Object.entries(line.with ?? {}).flatMap(([name, one]) => typeof one === "object" && "item" in one ? [[name, h(ItemLink, { title: one.title, to: "task", bare: true, onOpen: () => { this.go(one.item); } })]] : []));
    return h(AlertBar, { key: `line:${at}`, text: this.lineWords(line, true), places, tone: line.tone ?? "ink" });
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
  steps(add: Child): Child {
    const now = this.page.now.value;
    if (now?.fate !== "here") return undefined;
    return h(ActionRow, { label: words.doable },
      ...this.offered(now.steps).map(step => h(Button, { key: step.id, icon: step.icon, label: pair(step.name), tone: step.id === now.next ? "main" : "quiet", onPress: (from: From) => this.take(step, from) })),
      add,
      this.rare().length > 0 && h(UnfoldingAction, { key: "all", icon: "ellipsis", words: "icon", label: words.all, onPress: menu(() => this.rare()) }));
  }
  /** The next step and one beside it. All others stand in the list of what can be done. */
  offered(steps: readonly Step[]): readonly Step[] {
    const now = this.page.now.value, next = now?.fate === "here" ? now.next : undefined, plain = steps.filter(step => !step.rare);
    return [...plain.filter(step => step.id === next), ...plain.filter(step => step.id !== next).slice(0, 1)];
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
      ...this.moves(true), ...ui.lines(page.data.kind, { id: page.key }), ...ui.lines("item", { item: page.key }),
      ...this.tools().map(tool => ({ ...tool, id: `detail.${tool.id}`, section: "open" as const })),
      ...act(left.filter(step => step.destroys)),
    ];
  }

  question(): Child {
    const { step, gone } = this.page.question.value!;
    return gone ? h(AlertBar, { key: "question", tone: "warn", text: words.gone, exits: [{ label: words.close, onPress: () => { this.page.drop(); } }] }) : this.reason(step);
  }
  reason(step: Step): Child {
    const { page, screen } = this, { words: asked } = step;
    return h(Native, { key: `reason:${step.id}`, mount: (element: HTMLElement, life: Life) => {
      const label = screen.say(pair(asked!.name)), press = lastPress(element, life);
      const composer = screen.writing(life).composer(element, {
        shape: "short", label, hint: label, draft: this.draft(`step:${step.id}`), sendLabel: screen.say(pair(step.name)), ...(!asked!.needed && { sendEmpty: screen.say(pair(step.name)) }), onCancel: () => { page.drop(); },
        send: async typed => await page.confirm(typed, press()) ? { done: true } : { failed: screen.say(page.troubles.peek().get(step.id) ? pair(page.troubles.peek().get(step.id)!.says) : words.gone) },
      });
      life.own(page.writes({ settle: () => composer.settle(), get field() { return !composer.field.empty; } }));
      composer.field.focus();
    } });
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
    found = {
      label: pair(data.name), place: `detail.${page.data.kind}.${name}`, id: row => row.key, name: row => row.title, done: row => row.over === true, empty: pair(data.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), actions,
      facts: [{ id: "under", name: words.facts, width: 168, end: true, draw: row => row.under ? this.lineWords(row.under) : null }],
      sign: row => row.tick?.step && page.writable ? h(UnfoldingAction, { icon: row.tick.done ? "circle-check" : "circle", words: "icon", label: pair(row.tick.step.name), onPress: (from: From) => this.take(row.tick!.step!, from) }) : row.mark && h(StateMark, { state: row.mark, words: "hidden" }),
      after: row => row.mark && row.tick?.step && !["todo", "done"].includes(row.mark) ? h(StateMark, { state: row.mark }) : null,
      onOpen: row => row.item && this.go(row.item.key),
    };
    this.#lists.set(name, found);
    return found;
  }
  add(part: Part, close: () => void): Child {
    const { page } = this, { data, name } = part, can = data.add as { readonly typed?: unknown; readonly chosen?: unknown };
    return this.picks(name, pair(data.add!.name), () => can.chosen ? page.choices(name) : [], () => [], (value, _had, event) => { void page.add(name, { all: [value as Seen] }, event); }, close, can.typed ? { make: (typed, event) => { void page.add(name, { words: typed }, event); } } : {});
  }
  mark(name: string): Child {
    return h(Native, { key: "mark", mount: (element: HTMLElement, life: Life) => {
      element.dataset["part"] = name;
      life.effect(() => { if (this.screen.desk.at.value?.split("/")[0] === name) element.scrollIntoView({ block: "center" }); });
    } });
  }
  /** What a word of the folded line says about its part. */
  says({ name, data }: Part): Words {
    const all = this.page.rows[name]?.value ?? [], n = all.length, done = all.filter(row => row.over).length;
    if (!this.page.rows[name]) return pair(this.page.says[name]?.value ?? data.name);
    const said = data.says ? fill(pair(n === 1 ? data.says.one : data.says.many), { n }) : fill(words.counted, { name: pair(data.name), n });
    return done ? fill(done === n ? words.allDone : words.done, { says: said, done }) : said;
  }
  folds(): readonly Fold[] {
    const { page } = this, { folded, facts, advanced } = this.arranged.value, lines = shownOf(page.now.value)?.lines.slice(1) ?? [], n = facts.length + lines.length;
    return [
      ...folded.map(name => page.parts.find(part => part.name === name)!).map(part => ({ id: part.name, says: this.says(part), waits: part.data.waits && (page.rows[part.name]?.value ?? []).some(row => row.tick && !row.tick.done), draw: () => this.part(part) })),
      ...n + advanced.length > 0 ? [{ id: "facts", says: n > 1 ? fill(words.more, { n }) : n ? words.oneMore : words.advanced, draw: () => [...lines.map((line, at) => this.line(line, at + 1)), this.facts(facts), this.facts(advanced, words.advanced)] }] : [],
    ];
  }
  part(part: Part): Child {
    const { page, screen } = this, { name, data, code } = part;
    if (data.as === "text") return page.data.fields[name]?.shown !== "set" || page.text(name)?.text ? this.written(name, "long") : undefined;
    if (data.as === "own") {
      const draw = code?.draw;
      if (!draw) return h(AlertBar, { key: name, text: words.failed });
      return h(Native, { key: name, mount: (element: HTMLElement, life: Life) => { screen.draw(draw, element, life, page.stay, name === history.id ? this : { item: page.key, at: screen.desk.at.peek() }); } });
    }
    return [
      this.mark(name), list({ ...this.rows(part), rows: page.rows[name]!.value ?? [] }),
      data.add && page.may(name) && h(ActionRow, { key: "add", label: pair(data.name) }, h(Button, { icon: "plus", label: pair(data.add.name), onPress: popover({ title: pair(data.add.name), head: "heard", draw: close => this.add(part, close) }) })),
    ];
  }

  readonly arranged = derived(() => arrangedOf(this.page));
  body(): Child {
    const { page } = this, now = page.now.value, shown = shownOf(now);
    if (!now) return sentence(words.loading, {});
    if (!shown) return h(AlertBar, { text: now.fate === "on-its-way" ? words.away : words.unknown });
    const { words: said, centre, add } = this.arranged.value, sign = h(StateMark, { state: shown.state.mark, words: "none" });
    const stateWord = !shown.state.whole && this.states().length ? h(EditableWord, { name: words.state, value: pair(shown.state.words), sign, change: { turn: menu(() => this.states()) as never } }) : pair(shown.state.words);
    return [
      this.sentence(said, stateWord, this.where()),
      now.fate === "deleted" ? this.gone(now) : shown.lines.slice(0, 1).map((line, at) => this.line(line, at)),
      this.rivals(),
      this.troubles(),
      ...centre.map(name => this.part(page.parts.find(part => part.name === name)!)),
      page.report.value && this.line(page.report.value, -1),
      page.question.value ? this.question() : this.steps(this.adds(add, page.parts, (part, close) => this.add(part, close), this.moves(false))),
      h(Disclosure, { key: "rest", label: words.rest, place: `detail.${page.data.kind}`, folds: this.folds(), open: this.#unfolded }),
    ];
  }
  gone({ lines: [line], steps: [step] }: Extract<ItemNow, { readonly fate: "deleted" }>): Child {
    return h(AlertBar, { key: "deleted", tone: "warn", text: line ? this.lineWords(line) : words.deleted, ...(step && !this.page.question.value && { exits: [{ label: pair(step.name), onPress: (from: From) => this.take(step, from) }] as const }) });
  }
}

export class BlankView extends View {
  readonly blank: Blank;
  form: DetailForm | null = null;
  #text: { focus(): void } | null = null;

  constructor(screen: Screen, blank: Blank, life: Life) {
    const { stay } = blank;
    super(screen, {
      data: blank.data, key: blank.key, values: () => blank.values.value, seen: () => null, change: (name, value) => blank.change(name, value), may: name => blank.may(name), mayMake: name => blank.mayMake(name), make: (name, words, event) => blank.make(name, words, event),
      choices: name => blank.code.choices(name, null, stay), nameOf: (name, value) => blank.code.nameOf(name, value, stay),
      problem: () => { const found = blank.trouble.peek(); return found ? { says: found, changed: false } : null; }, forget: () => { blank.trouble.value = null; },
    }, stay.workspace.kind, life, Object.keys(blank.data.parts));
    this.blank = blank;
    let had: HTMLElement | null = null;
    life.effect(() => {
      const held = blank.busy.value, element = this.form?.layer.element;
      if (!element) return;
      if (held) had = element.ownerDocument.activeElement as HTMLElement | null;
      element.toggleAttribute("inert", held);
      if (!held && had?.isConnected) had.focus({ preventScroll: true });
    });
  }

  typing(name: string, shape: "line" | "long", hint: Name | undefined): Child {
    const { blank, screen } = this, label = screen.say(this.nameOf(name));
    return h(Native, { key: `${blank.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const both = { label, text: String(blank.values.peek()[name] ?? ""), hint: hint ? screen.say(pair(hint)) : label, onInput: () => { blank.change(name, field.text); } };
      const field = screen.writing(life).field(element, shape === "line" ? { ...both, shape, onSubmit: () => { this.#text?.focus(); } } : { ...both, shape });
      if (shape === "line") element.querySelector("textarea, [contenteditable='true']")?.setAttribute("data-first", ""); else this.#text = field;
    } });
  }
  override word(name: string): Child | Words {
    const base = super.word(name), field = this.blank.data.fields[name]!;
    if (!field.write || controlOf(field.type) !== "day" || !takesNull(this.blank.data, name) || !hasValue(this.source.values()[name]) || !this.source.may(name)) return base;
    return [
      base as Child,
      h(UnfoldingAction, {
        key: `${name}:clear`, icon: "x", label: words.clearDue, words: "icon",
        onPress: ({ at, life }: From) => {
          const place = at.closest(".orbit-sentence-pattern-place"), doc = at.ownerDocument;
          this.blank.change(name, null);
          life.frame(() => {
            const word = place?.querySelector<HTMLElement>(".orbit-editable-word");
            if (word && doc.activeElement === doc.body) word.focus({ preventScroll: true });
          });
        },
      }),
    ];
  }
  heading(): Child { const [name] = Object.entries(this.blank.data.fields).find(([, field]) => field.in === "title")!; return this.typing(name, "line", this.source.data.fields[name]!.name); }
  tools(): readonly ToolbarAction[] { return []; }
  create(event: unknown): Promise<unknown> { return this.screen.desk.create(this.blank, event); }

  body(): Child {
    const { blank, screen } = this, { creates, fields, parts, kind } = blank.data, values = blank.values.value, workspace = this.workspace, states = creates!.states;
    const { words: said, facts, add } = arrange(blank.data, {}, values, new Set(), name => blank.may(name), workspace), path = Object.entries(fields).filter(([, field]) => field.in === "path").map(([name]) => name);
    const at = states ? String(values[states.field] ?? states.normal) : "", waits = screen.desk.waiting.value.filter(one => one.key !== blank.key).at(-1), trouble = blank.trouble.value;
    const stateWord = states && h(EditableWord, { name: words.state, value: pair(states.options[at]!), change: { turn: menu(() => Object.entries(states.options).map(([id, name]) => ({ id: `detail.state.${id}`, label: pair(name), checked: id === at, onPress: () => { blank.change(states.field, id); } }))) as never } });
    return [
      waits && h(AlertBar, { key: "waits", text: fill(words.unfinished, { title: waits.title ? asWritten(waits.title) : words.untitled }), exits: [{ label: words.goOn, onPress: () => screen.desk.resume(waits.key) }, { label: words.discard, onPress: () => screen.desk.forget(waits.key) }] }),
      this.sentence(said, stateWord),
      this.facts([...path.filter(name => hasValue(values[name])), ...facts]),
      ...Object.entries(parts).filter(([name, part]) => part.as === "text" && blank.may(name)).map(([name, part]) => this.typing(name, "long", part.empty)),
      trouble && h(AlertBar, { key: "trouble", tone: "crit", text: pair(trouble) }),
      h(ActionRow, { key: `${kind}:foot`, label: words.doable },
        h(Button, { key: "create", tone: "main", label: words.create, ...(blank.missing && { blocked: pair(creates!.missing) }), onPress: (from: From) => this.create(from.event) }),
        this.adds([...path.filter(name => !hasValue(values[name])), ...add], [], () => undefined)),
    ];
  }
}
export const sentOf = (saved: Saved, say: (words: Words) => string) => "failed" in saved ? { failed: say(pair(saved.failed)) } : saved;
