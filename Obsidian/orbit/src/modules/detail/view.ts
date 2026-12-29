import { watchPoint } from "../../shared/points.ts";
import { noRoom, placesOf, unitOf, type Act, type Choice, type ItemNow, type Line, type Row, type Seen, type Step, type Text, type Values, type Workspace } from "../../contracts/detail.ts";
import type { ComposerHandle, DraftBase } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { Repeat, StoredRepeat } from "../../contracts/repeat.ts";
import { repeatWords } from "../../shared/days/repeat.ts";
import type { Day, Key, Name, Open, Revision, Stamp, Stay, Type } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorInput } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { rankIn } from "../../shared/rank.ts";
import {
  ActionRow, AlertBar, asWritten, Button, component, Contribution, dateSlip, derived, Disclosure, EditableWord, fill, formatDay, h, ItemLink, KeptAfterDelete, lastPress, list, menu, Native, notes, parseNaturalDate, PickerList, PlainField, popover, PropertyList, s, Segmented, sentence, state, StateMark, UnfoldingAction,
  type Child, type Fold, type Form, type From, type Life, type Line as MenuLine, type Moves, type Opened as Unfolded, type PickerOption, type Property, type Spot, type State, type ToolbarAction, type Verdict, type Words,
} from "../../ui/index.ts";
import { RepeatEditor } from "./repeat.ts";
import { Blank } from "./blank.ts";
import { FieldDrafts, type DraftSeen, type DraftTarget, type SavedDraft } from "./drafts.ts";
import { Page, shownOf, type Part, type Rival, type Saved, type Version } from "./page.ts";
import { arrange, controlOf, hasValue, nameOfField, takesNull, ticked } from "./rules.ts";
import type { Screen } from "./screen.ts";

type Empty = Record<string, never>;
export type DetailForm = Form<Empty>;

export const pair = ({ zh, en }: Name): Words => [zh, en];
/** One of several choices, or a day such as Today, as it stands in the middle of a sentence. */
const inside = (words: Words | undefined): Words | undefined => words && [words[0], /^(?:[A-Z][a-z]+$|(?:Today|Tomorrow|Yesterday)\b)/.test(words[1]) ? words[1][0]!.toLowerCase() + words[1].slice(1) : words[1]];
const both = (make: (language: "zh" | "en") => string): Words => [make("zh"), make("en")];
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
  save: ["保存", "Save"], keepMine: ["保留我的", "Keep mine"], elsewhereWord: ["别处", "Elsewhere"],
  draftNotSavedActs: ["上次未保存。{save} {discard}", "Not saved yet. {save} {discard}"],
  draftWithSavedActs: ["上次未保存（已保存：{saved}）。{save} {discard}", "Not saved yet (saved: {saved}). {save} {discard}"],
  draftOvertaken: ["上次未保存。", "Not saved yet."],
  draftFieldSave: ["{field}尚未保存：“{text}” {save} {discard}", "{field} not saved yet: “{text}” {save} {discard}"],
  draftFieldOnly: ["{field}尚未保存：“{text}” {discard}", "{field} not saved yet: “{text}” {discard}"],
  draftFieldChanged: ["{field}尚未保存：“{text}”（当前已保存：{saved}）{keep} {discard}", "{field} not saved yet: “{text}” (currently saved: {saved}) {keep} {discard}"],
  draftHereSave: ["尚未保存：“{text}” {save} {discard}", "Not saved yet: “{text}” {save} {discard}"],
  draftHereOnly: ["尚未保存：“{text}” {discard}", "Not saved yet: “{text}” {discard}"],
  draftHereChanged: ["尚未保存：“{text}”（当前已保存：{saved}）{keep} {discard}", "Not saved yet: “{text}” (currently saved: {saved}) {keep} {discard}"],
  draftFold: ["{name}，尚未保存", "{name}, not saved yet"],
  draftAddActs: ["{field}尚未保存：“{text}” {add} {discard}", "{field} not saved yet: “{text}” {add} {discard}"],
  draftStepActs: ["上次未提交的内容，尚未保存。{discard}", "Not sent yet from earlier. {discard}"],
  notJoined: ["尚未加入", "not joined"],
  alsoKnown: ["也叫 {name}", "also known as {name}"],
  moveBefore: ["放到“{title}”前面", "Place before {title}"],
  moveAfter: ["放到“{title}”后面", "Place after {title}"],
  samePlace: ["已经在当前位置", "Already in this place"],
  cannotMove: ["无法放到这里", "Can’t move here"],
  accountSwitched: ["当前账号已切换，原账号未保存的内容已暂时隐藏，切回原账号后将继续显示。", "Account switched. Unsaved drafts from the previous account are hidden until that account returns."],
  unconfirmedMake: ["尚未确认新{field}“{text}”：请先选择、创建或清空后再新建。", "Unconfirmed new {field} “{text}”: choose, create or clear it before creating."],
  invalidDay: ["{field}的日期无法识别：“{text}”。", "Unrecognized date for {field}: “{text}”."],
} satisfies Record<string, Words>;

interface Held { readonly value: unknown; readonly typed: State<string>; readonly seen: Seen | null; readonly problem: State<Words | null>; draft: DraftTarget | null }
const Opened = component({
  id: "detail-opened", name: ["打开时的样子", "What stood there when it opened"], purpose: ["记住小窗打开时显示的值和版本，选择据此提交。", "Remembers the value and the version that a slip showed when it opened, for the choice that is made on it."],
  props: { hold: s.own<(life: Life) => Held>(), draw: s.own<(held: Held) => Child>(), onLeave: s.optional(s.own<(held: Held) => void>()) }, words: {}, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const held = ui.props.peek().hold(ui.life);
  ui.life.own(() => ui.props.peek().onLeave?.(held));
  return ({ draw }) => draw(held);
});
interface Source {
  readonly data: Page["data"];
  readonly key: string;
  readonly stay: Stay;
  values(): Values;
  seen(): Seen | null;
  change(name: string, value: unknown, event?: Event, seen?: Seen | null): unknown;
  may(name: string): boolean;
  whyNot?(name: string): Name | undefined;
  mayMake(name: string): boolean;
  make(name: string, words: string, event?: Event, seen?: Seen | null, key?: string): unknown;
  choices(name: string): readonly Choice[];
  nameOf(name: string, value: unknown): string;
  problem(name: string): { readonly says: Name; readonly changed: boolean } | null;
  forget(name: string): void;
}

function afterFieldUpdate(el: HTMLElement, life: Life, run: () => void): void {
  el.ownerDocument.defaultView?.queueMicrotask(() => { if (!life.ended) run(); });
}

abstract class View {
  readonly screen: Screen;
  readonly source: Source;
  readonly workspace: Workspace;
  readonly asked: Readonly<Record<string, State<string>>>;
  readonly openSlips = state<ReadonlySet<string>>(new Set());
  readonly #committing = state<ReadonlySet<string>>(new Set());
  readonly drafts: FieldDrafts;
  readonly life: Life;
  readonly #restoredTyped = new Map<string, string>();
  readonly #restoredSeen = new Map<string, DraftTarget>();
  readonly focusedRestored = state<ReadonlySet<string>>(new Set());
  readonly #owner: string;
  readonly #me: State<string>;

  constructor(screen: Screen, source: Source, workspace: Workspace, life: Life, parts: readonly string[]) {
    this.screen = screen;
    this.source = source;
    this.workspace = workspace;
    this.life = life;
    const { stay, report, random } = screen.desk.ports;
    this.#owner = source.stay.me;
    this.#me = state(source.stay.me);
    if (typeof source.stay.on === "function") {
      source.stay.on(identityChanged, () => { this.#me.value = source.stay.me; });
    }
    this.drafts = new FieldDrafts(stay, source.key, life, report, { random, done: draft => this.draftDone(draft) });
    const names = Object.keys(source.data.fields);
    this.asked = Object.fromEntries([...names, ...parts].map(name => [name, state("")]));
  }

  get otherAccount(): boolean { return this.#me.value !== this.#owner; }
  hasDraft(slot: string): boolean { return !this.otherAccount && this.drafts.entries.value.has(slot); }
  restoredDraft(slot: string): SavedDraft | undefined { return this.otherAccount || this.openSlips.value.has(slot) || this.#committing.value.has(slot) ? undefined : this.drafts.entries.value.get(slot); }
  #markCommitting(slot: string, active: boolean): void {
    const cur = this.#committing.peek();
    if (cur.has(slot) === active) return;
    const next = new Set(cur);
    if (active) next.add(slot);
    else next.delete(slot);
    this.#committing.value = next;
  }
  recordDraft(slot: string, raw: string, base: DraftBase | null, seen?: DraftTarget | null): DraftSeen | null {
    return this.drafts.save(slot, raw, base, seen);
  }
  protected async draftDone(draft: SavedDraft): Promise<boolean> {
    if (!draft.sending || !draft.slot.startsWith("add:")) return false;
    const name = draft.slot.slice(4), field = this.source.data.fields[name];
    if (!field?.make) return false;
    const outcome = await this.screen.desk.ports.stay.became(field.make.act(draft.text || "x").by, draft.sending);
    if (outcome.is !== "done") return false;
    const value = (field.make.made as (out: unknown) => unknown)(outcome.out), current = this.source.values()[name];
    return field.type.merges === "each" ? Array.isArray(current) && current.some(one => idOf(one) === idOf(value)) : idOf(current) === idOf(value);
  }
  plainSchema(type: Type<any>) {
    const schema = (type.of?.json ?? type.json) as { readonly minimum?: number; readonly maximum?: number; readonly type?: string };
    const min = typeof schema.minimum === "number" ? schema.minimum : 0, max = typeof schema.maximum === "number" ? schema.maximum : undefined, whole = schema.type === "integer";
    const validate = (raw: string): Words | undefined => {
      if (!raw.trim()) return undefined;
      const num = Number(raw);
      if (!Number.isFinite(num) || (whole && !Number.isSafeInteger(num))) return max !== undefined ? fill(whole ? words.wholeRange : words.range, { min, max }) : words.notNumber;
      if (num < min || (max !== undefined && num > max)) return max !== undefined ? fill(whole ? words.wholeRange : words.range, { min, max }) : num < min ? fill(words.tooSmall, { min }) : fill(words.tooLarge, { max: max! });
      return undefined;
    };
    return { min, max, whole, validate };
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

  picks(name: string, label: Words, choices: () => readonly Choice[], chosen: () => readonly unknown[], pick: (value: unknown, had: boolean, event: Event) => unknown, close: () => void, more: { readonly multiple?: boolean; readonly make?: (words: string, event: Event, key?: string) => unknown; readonly held?: Held; readonly seen?: { draft: DraftTarget | null }; readonly onDone?: () => void } = {}): Child {
    const byId = new Map<string, unknown>(), options = (): readonly PickerOption[] => {
      const all = [...choices()], had = chosen().filter(value => !all.some(one => idOf(one.value) === idOf(value))).map(value => ({ value, title: this.source.nameOf(name, value) }) as Choice);
      return [...had, ...all].map(one => {
        byId.set(idOf(one.value), one.value);
        const face = one.face;
        const note = one.under ? asWritten(one.under)
          : face?.stands === "not-joined" ? words.notJoined
            : face?.also?.[0] ? fill(words.alsoKnown, { name: face.also[0] }) : undefined;
        return {
          id: idOf(one.value),
          label: asWritten(one.title),
          ...(note && { note }),
          ...(one.mark && { state: one.mark }),
          ...(one.refused && { refused: pair(one.refused) }),
          ...(face && {
            person: { name: one.title, kind: face.kind, behalf: face.of, left: face.stands === "left" },
            ...(face.also && { keywords: face.also }),
          }),
        };
      });
    };
    const kind = choices().some(one => one.face !== undefined) ? "people" : "generic";
    const { make, held } = more, tracked = more.seen ?? held, slot = make ? `add:${name}` : null;
    const snap = () => tracked ? tracked.draft && { ...tracked.draft } : undefined;
    const shut = (target?: DraftTarget | null, submitted?: string) => {
      if (!more.multiple || submitted === undefined || this.asked[name]!.peek().trim() === submitted) this.asked[name]!.value = "";
      if (slot) this.drafts.clear(slot, target !== undefined ? target : snap());
      if (tracked && (!submitted || tracked.draft?.text === submitted)) tracked.draft = null;
      if (!more.multiple) close();
    };
    return h(PickerList, { spec: {
      label, options, kind, workspace: this.workspace === "solo" ? "personal" : "team", wakeableOnly: false, multiple: more.multiple === true, showSearch: true, inline: false,
      query: this.asked[name]!, selectedIds: () => chosen().map(idOf), onClose: reason => {
        if (held && !more.multiple && reason === "done") return;
        this.asked[name]!.value = "";
        if (slot && reason === "escape") { this.drafts.clear(slot, snap()); if (tracked) tracked.draft = null; }
        if (reason === "done" && more.onDone) { more.onDone(); return; }
        close();
      },
      ...(make && { onCreate: (query: string, event: Event) => {
        const target = snap();
        const current = slot ? this.drafts.get(slot) : undefined;
        const submit = async () => {
          if (slot) await this.drafts.settle();
          const settled = slot ? this.drafts.get(slot) : current;
          const key = settled && settled.text === query ? settled.sending ?? undefined : current && current.text === query ? current.sending ?? undefined : undefined;
          return make(query, event, key);
        };
        const restore = () => { if (!this.asked[name]!.peek()) this.asked[name]!.value = query; };
        if (!held) {
          void submit().then(ok => { if (ok !== false) shut(target, query); else restore(); });
          return;
        }
        void this.apply(name, submit, held, () => shut(target, query), restore);
      } }),
      onSelect: (option: PickerOption, event: Event) => {
        const one = byId.get(option.id), had = chosen().some(each => idOf(each) === option.id), target = snap();
        if (!held) {
          void Promise.resolve(pick(one, had, event)).then(ok => { if (ok !== false) shut(target); });
          return;
        }
        void this.apply(name, () => pick(one, had, event), held, () => shut(target));
      },
    } });
  }

  hold(name: string): Held { const value = this.source.values()[name]; return { value, typed: state(text(value)), seen: this.source.seen(), problem: state<Words | null>(null), draft: null }; }
  captureSlip(slot: string, base: DraftBase | null, baseText: string, clearOnEmpty: boolean, child: Child, query?: State<string>, tracked?: { draft: DraftTarget | null }): Child {
    const clearSeen = () => {
      this.drafts.clear(slot, tracked ? tracked.draft && { ...tracked.draft } : undefined);
      if (tracked) tracked.draft = null;
    };
    const capture = (raw: string) => {
      if (clearOnEmpty && !raw.trim()) clearSeen();
      else {
        const saved = this.recordDraft(slot, raw, base, tracked ? tracked.draft : undefined);
        if (tracked) tracked.draft = saved;
      }
    };
    return [
      child,
      h(Native, {
        key: `watch:${slot}`,
        mount: (el: HTMLElement, life: Life) => {
          el.hidden = true;
          const host = el.parentElement;
          if (!host) return;
          life.on(host, "input", event => {
            const target = event.target as HTMLInputElement | HTMLTextAreaElement | null;
            if (target && "value" in target) capture(target.value);
          });
          life.on(host, "compositionend", event => {
            const target = event.target as HTMLInputElement | HTMLTextAreaElement | null;
            if (target && "value" in target) capture(target.value);
          });
          life.on(host, "keydown", event => {
            const ke = event as KeyboardEvent;
            if ((ke.key === "ArrowUp" || ke.key === "ArrowDown") && !ke.isComposing) {
              const target = ke.target as HTMLInputElement | null;
              if (target && "value" in target) afterFieldUpdate(el, life, () => { capture(target.value); });
            }
          });
          life.on(host, "keyup", event => {
            const ke = event as KeyboardEvent;
            if (ke.key !== "Escape" || ke.isComposing) return;
            const target = ke.target as HTMLInputElement | null;
            if (query ? !query.peek() : clearOnEmpty ? target && !target.value.trim() : target && target.value === baseText) {
              clearSeen();
            }
          });
          life.on(host, "click", () => {
            if (query && !query.peek()) clearSeen();
          });
        },
      }),
    ];
  }
  opened(name: string, close: () => void): Child {
    const field = this.source.data.fields[name]!, control = controlOf(field.type);
    const hasMake = control === "words" || ((control === "one" || control === "line") && this.source.mayMake(name));
    const slot = hasMake ? `add:${name}` : name;
    return h(Opened, {
      hold: () => {
        const next = new Set(this.openSlips.peek());
        next.add(name);
        next.add(slot);
        this.openSlips.value = next;
        const held = this.hold(name);
        const existing = this.drafts.get(slot);
        if (existing) {
          held.draft = { revision: existing.revision, text: existing.text };
          if (control === "number") held.typed.value = existing.text;
          else if (hasMake && !this.asked[name]!.peek()) this.asked[name]!.value = existing.text;
        }
        return held;
      },
      onLeave: held => {
        const next = new Set(this.openSlips.peek());
        next.delete(name);
        next.delete(slot);
        this.openSlips.value = next;
        if (held.problem.peek()) this.source.forget(name);
      },
      draw: held => {
        const baseText = text(held.value);
        const base: DraftBase | null = control === "words" ? null : { text: baseText, revision: held.seen?.revision ?? "" };
        const inner = this.control(name, close, held);
        const wrapped = control === "number" || control === "day" || hasMake
          ? this.captureSlip(slot, base, baseText, control === "day" || hasMake, inner, hasMake ? this.asked[name] : undefined, held)
          : inner;
        return [wrapped, control !== "number" && held.problem.value && h(AlertBar, { key: "problem", tone: "crit", text: held.problem.value })];
      },
    });
  }
  control(name: string, close: () => void, held = this.hold(name)): Child {
    const field = this.source.data.fields[name]!, { type, unit } = field, label = this.nameOf(name), control = controlOf(type), value = () => this.source.values()[name];
    if (control === "choice") return h(Segmented, { label, along: "column", value: held.typed, options: Object.entries(this.options(type)).map(([id, one]) => ({ id, label: pair(one) })), onPick: (id: string, event: Event) => { void this.apply(name, () => this.commit(name, id, event, held.seen), held, close); } });
    if (control === "repeat") return h(RepeatEditor, {
      saved: (held.value ?? null) as StoredRepeat | null, due: (this.source.values()["due"] ?? null) as string | null,
      save: (repeat: Repeat | null, event: Event) => { void this.apply(name, () => this.commit(name, repeat, event, held.seen), held, close); },
    });
    if (control === "day") return dateSlip({ label, value: String(held.value ?? ""), onCommit: day => { const target = held.draft && { ...held.draft }; void this.apply(name, () => this.commit(name, day || null, undefined, held.seen), held, () => { this.drafts.clear(name, target); held.draft = null; close(); }); }, onClose: reason => { if (reason === "escape") { this.drafts.clear(name, held.draft && { ...held.draft }); held.draft = null; } if (reason !== "done") close(); } });
    if (control === "one" || control === "line") return this.picks(name, label, () => this.source.choices(name), () => hasValue(held.value) ? [held.value] : [], (one, had, event) => this.commit(name, had ? null : one, event, held.seen), close,
      { held, ...(this.source.mayMake(name) && { make: (words, event, key) => this.source.make(name, words, event, held.seen, key) }) });
    if (control === "many" || control === "words") {
      return this.picks(name, label, () => this.source.choices(name), () => (value() as readonly unknown[] | undefined) ?? [], (one, had, event) => this.commit(name, had ? { remove: [one] } : { add: [one] }, event), close,
        { multiple: true, held, ...(control === "words" && { make: (words: string, event: Event) => this.commit(name, { add: [words] }, event) }) });
    }
    const { min, max, validate } = this.plainSchema(type);
    return h(PlainField, {
      label, value: held.typed, kind: "number", place: "slip", min, ...(max !== undefined && { max }), ...(unit && { unit: pair(unit.many), unitOne: pair(unit.one) }), validate, first: true,
      keep: { read: () => null, write: (_, saved) => { if (saved === null) { this.drafts.clear(name, held.draft && { ...held.draft }); held.draft = null; } return true; } },
      onCommit: async (entered: string, event?: Event) => {
        const target = held.draft && { ...held.draft };
        this.#markCommitting(name, true);
        try {
          const ok = await this.apply(name, () => this.commit(name, entered.trim() ? Number(entered) : null, event, held.seen), held, close);
          if (ok) { this.drafts.clear(name, target); held.draft = null; return; }
          const err = held.problem.peek();
          if (err) throw { says: { zh: err[0], en: err[1] } };
        } finally {
          this.#markCommitting(name, false);
        }
      },
    });
  }
  restoredPlain(name: string, draft: SavedDraft | undefined, held: Held): Child {
    const field = this.source.data.fields[name]!, { type, unit } = field, { min, max, validate } = this.plainSchema(type);
    const stored = this.source.values()[name], storedText = text(stored), savedSaid = this.said(name, stored);
    const base = draft?.base ?? { text: storedText, revision: this.source.seen()?.revision ?? "" };
    const overtaken = draft !== undefined && draft.base !== null && storedText !== draft.base.text;
    const { typed: storedSignal, problem } = held;
    const currentRaw = () => this.#restoredTyped.get(name) ?? draft?.text ?? storedText;
    const blurRestored = () => {
      if (!this.focusedRestored.peek().has(name)) return;
      const next = new Set(this.focusedRestored.peek());
      next.delete(name);
      this.focusedRestored.value = next;
    };
    const currentTarget = (): DraftTarget | null => {
      const tracked = this.#restoredSeen.get(name);
      if (tracked) return { ...tracked };
      return draft ? { revision: draft.revision, text: draft.text } : null;
    };
    const discard = (target: DraftTarget | null = currentTarget()) => {
      problem.value = null;
      this.#restoredTyped.delete(name);
      this.#restoredSeen.delete(name);
      blurRestored();
      this.drafts.clear(name, target);
      this.source.forget(name);
    };
    const save = async (event?: Event) => {
      if (overtaken) return;
      const raw = currentRaw(), invalid = validate(raw);
      if (invalid) { problem.value = invalid; return; }
      const target = currentTarget();
      problem.value = null;
      this.#markCommitting(name, true);
      try {
        const ok = await this.commit(name, raw.trim() ? Number(raw) : null, event, this.source.seen());
        if (ok !== false) { discard(target); return; }
        const found = this.source.problem(name);
        problem.value = found ? pair(found.says) : words.notSaved;
      } finally {
        this.#markCommitting(name, false);
      }
    };
    const onTyped = (raw: string) => {
      problem.value = null;
      this.#restoredTyped.set(name, raw);
      const saved = this.recordDraft(name, raw, base, currentTarget());
      if (saved) this.#restoredSeen.set(name, saved);
      else this.#restoredSeen.delete(name);
    };
    return [
      h(PlainField, {
        key: `restored:${name}`,
        label: this.nameOf(name), value: storedSignal, kind: "number", place: "slip", min, ...(max !== undefined && { max }), ...(unit && { unit: pair(unit.many), unitOne: pair(unit.one) }), validate,
        keep: { read: () => draft ? { values: { value: draft.text }, since: { value: draft.base?.text ?? storedText }, sent: {} } : null, write: () => true },
        ...(problem.value && { problem: problem.value }),
        ...(overtaken && { changed: {
          ...(this.workspace === "solo" && { who: words.elsewhereWord }),
          value: savedSaid ? this.screen.say(savedSaid) : this.screen.say(words.nothing),
          keep: () => { this.drafts.rebase(name, storedText, this.source.seen()?.revision ?? ""); },
          take: () => discard(),
        } }),
      }),
      h(Native, {
        key: `restored:${name}:watch`,
        mount: (el: HTMLElement, life: Life) => {
          el.hidden = true;
          const host = el.closest(".orbit-property-list-value") ?? el.parentElement;
          if (!host) return;
          const syncDecides = () => {
            const buttons = host.querySelectorAll<HTMLButtonElement>(".orbit-sentence-pattern button");
            if (buttons.length >= 2) {
              buttons[0]!.toggleAttribute("data-decides", !validate(currentRaw()));
              buttons[1]!.setAttribute("data-decides", "");
            } else if (buttons.length === 1) {
              buttons[0]!.setAttribute("data-decides", "");
            }
          };
          life.effect(() => { this.drafts.entries.value; afterFieldUpdate(el, life, syncDecides); });
          life.on(host, "focusin", () => {
            if (this.focusedRestored.peek().has(name)) return;
            const next = new Set(this.focusedRestored.peek());
            next.add(name);
            this.focusedRestored.value = next;
          });
          life.on(host, "focusout", event => {
            const to = (event as FocusEvent).relatedTarget as Node | null;
            if (to && host.contains(to)) return;
            blurRestored();
          });
          life.on(host, "input", event => {
            const target = event.target as HTMLInputElement | null;
            if (target && "value" in target) { onTyped(target.value); syncDecides(); }
          });
          life.on(host, "compositionend", event => {
            const target = event.target as HTMLInputElement | null;
            if (target && "value" in target) { onTyped(target.value); syncDecides(); }
          });
          life.on(host, "keydown", event => {
            const ke = event as KeyboardEvent;
            if (ke.isComposing) return;
            if (ke.key === "Enter") { ke.preventDefault(); ke.stopPropagation(); void save(ke); }
            else if (ke.key === "ArrowUp" || ke.key === "ArrowDown") {
              const target = ke.target as HTMLInputElement | null;
              if (target && "value" in target) afterFieldUpdate(el, life, () => { onTyped(target.value); });
            }
          }, { capture: true });
          life.on(host, "keyup", event => {
            const ke = event as KeyboardEvent;
            if (ke.key !== "Escape" || ke.isComposing) return;
            const target = ke.target as HTMLInputElement | null;
            if (target && target.value === storedText) discard();
          });
        },
      }),
      overtaken
        ? sentence(words.draftOvertaken, {}, "side")
        : savedSaid
          ? sentence(words.draftWithSavedActs, {
            saved: savedSaid,
            save: h(Button, { label: words.save, onPress: ({ event }: From) => save(event) }),
            discard: h(Button, { label: words.discard, onPress: () => discard() }),
          }, "side")
          : sentence(words.draftNotSavedActs, {
            save: h(Button, { label: words.save, onPress: ({ event }: From) => save(event) }),
            discard: h(Button, { label: words.discard, onPress: () => discard() }),
          }, "side"),
    ];
  }
  restoredFieldLine(name: string, named: boolean): Child {
    if (!this.drafts.entries.value.size) return null;
    const field = this.source.data.fields[name];
    if (!field?.write || ["title", "text", "rows"].includes(field.in) || (field.for && field.for !== this.workspace) || !this.source.may(name)) return null;
    const dayDraft = this.restoredDraft(name), addDraft = this.restoredDraft(`add:${name}`);
    if (!dayDraft && !addDraft) return null;
    const control = controlOf(field.type);
    const stored = this.source.values()[name], storedText = text(stored), savedSaid = this.said(name, stored);
    if (control === "day" && dayDraft) {
      const overtaken = dayDraft.base !== null && storedText !== dayDraft.base.text;
      const parsed = parseNaturalDate(dayDraft.text);
      const parsedDay = parsed && "value" in parsed ? parsed.value : null;
      const discard = h(Button, { label: words.discard, onPress: () => { this.drafts.clear(name, dayDraft); } });
      if (overtaken) {
        const keep = h(Button, { label: words.keepMine, onPress: () => { this.drafts.rebase(name, storedText, this.source.seen()?.revision ?? ""); } });
        return named
          ? sentence(words.draftFieldChanged, { field: this.nameOf(name), text: asWritten(dayDraft.text), saved: savedSaid ?? words.nothing, keep, discard }, "side")
          : sentence(words.draftHereChanged, { text: asWritten(dayDraft.text), saved: savedSaid ?? words.nothing, keep, discard }, "side");
      }
      if (parsedDay) {
        const save = h(Button, { label: words.save, onPress: async ({ event }: From) => { if (await this.commit(name, parsedDay, event, this.source.seen()) !== false) this.drafts.clear(name, dayDraft); } });
        return named
          ? sentence(words.draftFieldSave, { field: this.nameOf(name), text: asWritten(dayDraft.text), save, discard }, "side")
          : sentence(words.draftHereSave, { text: asWritten(dayDraft.text), save, discard }, "side");
      }
      return named
        ? sentence(words.draftFieldOnly, { field: this.nameOf(name), text: asWritten(dayDraft.text), discard }, "side")
        : sentence(words.draftHereOnly, { text: asWritten(dayDraft.text), discard }, "side");
    }
    if ((control === "words" || ((control === "one" || control === "line") && this.source.mayMake(name))) && addDraft) {
      const slot = `add:${name}`;
      const overtaken = control !== "words" && addDraft.base !== null && storedText !== addDraft.base.text;
      const discard = h(Button, { label: words.discard, onPress: () => { this.drafts.clear(slot, addDraft); } });
      if (overtaken) {
        const keep = h(Button, { label: words.keepMine, onPress: () => { this.drafts.rebase(slot, storedText, this.source.seen()?.revision ?? ""); } });
        return named
          ? sentence(words.draftFieldChanged, { field: this.nameOf(name), text: asWritten(addDraft.text), saved: savedSaid ?? words.nothing, keep, discard }, "side")
          : sentence(words.draftHereChanged, { text: asWritten(addDraft.text), saved: savedSaid ?? words.nothing, keep, discard }, "side");
      }
      const save = h(Button, { label: words.save, onPress: async ({ event }: From) => {
        const ok = control === "words"
          ? await this.commit(name, { add: [addDraft.text] }, event, this.source.seen())
          : await this.source.make(name, addDraft.text, event, this.source.seen(), addDraft.sending ?? undefined);
        if (ok !== false) this.drafts.clear(slot, addDraft);
      } });
      return named
        ? sentence(words.draftFieldSave, { field: this.nameOf(name), text: asWritten(addDraft.text), save, discard }, "side")
        : sentence(words.draftHereSave, { text: asWritten(addDraft.text), save, discard }, "side");
    }
    return null;
  }

  word(name: string): Child | Words {
    const field = this.source.data.fields[name]!, value = this.said(name, this.source.values()[name]), said = ["choice", "day"].includes(controlOf(field.type)) ? inside(value) : value, missing = pair(field.empty ?? nameOfField(field, this.workspace));
    if (!field.write || !this.source.may(name)) {
      const locked = field.write ? this.source.whyNot?.(name) : undefined;
      if (locked) return h(EditableWord, { name: this.nameOf(name), ...(said && { value: said }), missing, locked: pair(locked), change: { slip: (close: () => void) => this.opened(name, close) } });
      return said ?? missing;
    }
    return h(EditableWord, { name: this.nameOf(name), ...(said && { value: said }), missing, change: { slip: (close: () => void) => this.opened(name, close) } });
  }
  sentence(said: Name, stateWord: Child | Words, where?: Child | Words): Child {
    const places = placesOf(said.en);
    const main = sentence(pair(said), Object.fromEntries(places.map(place => [place, place === "state" ? stateWord : place === "where" ? where : this.word(place)])) as never);
    const notes = places.filter(place => place !== "state" && place !== "where").map(place => this.restoredFieldLine(place, true)).filter(Boolean);
    return notes.length ? [main, ...notes] : main;
  }
  facts(names: readonly string[], label: Words = words.facts): Child {
    const values = this.source.values(), properties = names.map((name): Property => {
      const field = this.source.data.fields[name]!, said = this.said(name, values[name]);
      const writable = Boolean(field.write && this.source.may(name));
      const draft = writable ? this.restoredDraft(name) : undefined;
      const keep = writable && this.focusedRestored.value.has(name);
      if ((draft || keep) && controlOf(field.type) === "number") {
        return { id: name, name: this.nameOf(name), draw: h(Opened, {
          key: `restored:${name}`,
          hold: life => {
            const held = this.hold(name);
            life.effect(() => { held.typed.value = text(this.source.values()[name]); });
            return held;
          },
          draw: held => this.restoredPlain(name, draft, held),
        }) };
      }
      const note = writable ? this.restoredFieldLine(name, false) : null;
      if (note) {
        return {
          id: name, name: this.nameOf(name),
          draw: [h(EditableWord, { name: this.nameOf(name), ...(said && { value: said }), missing: pair(field.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), change: { slip: close => this.opened(name, close) } }), note],
        };
      }
      if (writable) return { id: name, name: this.nameOf(name), ...(said && { value: said }), missing: pair(field.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), change: { slip: close => this.opened(name, close) } };
      const locked = field.write ? this.source.whyNot?.(name) : undefined;
      return locked ? { id: name, name: this.nameOf(name), ...(said && { value: said }), missing: pair(field.empty ?? { zh: words.nothing[0], en: words.nothing[1] }), locked: pair(locked), change: { slip: close => this.opened(name, close) } }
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
    if (add?.typed || add?.notes || !add && field && !["one", "many", "line"].includes(controlOf(field.type)) || field && this.source.mayMake(name)) return true;
    return this.source.choices(name).length > 0;
  }
  draft(field: string): readonly [string, ...string[]] { const { stay } = this.screen.desk.ports; return ["detail", this.#owner, stay.workspace.name, this.source.key, field]; }
}

function arrangedOf(page: Page, drafts?: ReadonlyMap<string, SavedDraft>, focused?: ReadonlySet<string>) {
  const values = shownOf(page.now.value)?.values ?? {};
  const filled = new Set(page.parts.filter(({ name, data }) => {
    if (drafts?.has(`add:${name}`)) return true;
    if (data.as === "text") return Boolean(page.text(name)?.text);
    const rows = page.rows[name];
    return rows ? (rows.value?.length ?? 0) > 0 : data.as === "own" && page.says[name]?.value !== null;
  }).map(part => part.name));
  const out = arrange(page.data, Object.fromEntries(page.parts.map(part => [part.name, part.data])), values, filled, name => page.may(name), page.stay.workspace.kind, (shownOf(page.now.value)?.path.length ?? 0) > 0);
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
  /** What a link leads to stands open, whatever this person has folded. */
  readonly #unfolded = state<Unfolded>(undefined);
  readonly #lists = new Map<string, Omit<Parameters<typeof list<Row>>[0], "rows">>();
  readonly #restoredStep = state<string | null>(null);
  #stepComposer: ComposerHandle | null = null;
  readonly #identity = state<IdentityReads | undefined>(undefined);
  readonly #identityTick = state(0);
  form: DetailForm | null = null;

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
    const reveal = derived(() => {
      void screen.desk.atTurn.value;
      const name = screen.desk.at.value?.split("/")[0];
      if (name && page.parts.some(part => part.name === name)) return name;
      const { folded, facts, advanced } = this.arranged.value;
      return folded.find(part => this.restoredDraft(`add:${part}`)) ??
        ([...facts, ...advanced].some(field => this.restoredDraft(field) || this.restoredDraft(`add:${field}`)) ? "facts" : undefined);
    });
    life.effect(() => {
      void screen.desk.atTurn.value;
      const target = reveal.value;
      if (target) this.#unfolded.value = target;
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

  /** Where it belongs, as a word of its sentence: the nearest thing above it, one press away. */
  where(): Child | Words | undefined {
    const step = shownOf(this.page.now.value)?.path.at(-1);
    if (!step) return undefined;
    const { title, item } = step;
    return item ? h(ItemLink, { title, to: "task", bare: true, onOpen: beside => { this.go(item, beside); } }) : [`“${title}”`, title];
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
    const { page, screen } = this, field = page.data.fields[name]!, base = page.text(name), label = this.nameOf(name), at = screen.say(label);
    const hint = field.in === "text" ? page.data.parts[name]?.empty : undefined, asked = hint && screen.say(pair(hint));
    if (!base) return sentence(words.loading, {}, "side");

[Showing lines 1-747 of 1284 (50.0KB limit). Use offset=748 to continue.]