import { watchPoint } from "../../shared/points.ts";
import { copyLinkMenu, history, noRoom, placesOf, unitOf, type Act, type Choice, type ItemNow, type Line, type Row, type Seen, type Step, type Text, type Values, type Whole, type Workspace } from "../../contracts/detail.ts";
import type { ComposerHandle, DraftBase } from "../../contracts/editor.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import type { Repeat, StoredRepeat } from "../../contracts/repeat.ts";
import { repeatWords } from "../../shared/days/repeat.ts";
import type { Day, Key, Name, Open, Revision, Stamp, Stay, Type } from "../../kernel/index.ts";
import { authorLabel, authorOf, nameAuthor, writtenAt, type AuthorInput } from "../../shared/author.ts";
import { localDay } from "../../shared/day.ts";
import { privateWords } from "../../shared/private.ts";
import { rankIn } from "../../shared/rank.ts";
import {
  ActionRow, AlertBar, asWritten, Button, Chip, claimKeys, component, Contribution, dateSlip, dayWords, derived, Disclosure, EditableWord, fill, formatDay, h, ItemLink, KeptAfterDelete, lastPress, list, menu, Native, notes, parseNaturalDate, PickerList, PlainField, popover, PropertyList, s, Segmented, sentence, state, StateMark, Switch, toast, UnfoldingAction,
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
export const momentOf = (at: string): Words => {
  const time = new Date(at);
  return both(language => `${formatDay(localDay(at) as Day, language)} ${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`);
};
const idOf = (value: unknown): string => typeof value === "string" ? value : value && typeof value === "object" && "key" in value ? String(value.key) : JSON.stringify(value ?? "");
const LINKED = ["task", "decision", "project"] as const;
/** What a link to an item leads to, for its sign and for whoever hears it read. */
const kindOf = (item: Key) => LINKED.find(kind => item.startsWith(`${kind}:`)) ?? "task";
const text = (value: unknown): string => value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);

const words = {
  state: ["状态", "State"], add: ["添加", "Add"], all: ["全部操作", "All actions"], doable: ["可以做的事", "What can be done"], facts: ["信息", "Facts"],
  refused: ["{field}未修改：{reason}", "{field} was not changed: {reason}"], stepRefused: ["操作未完成：{reason}", "Action could not be completed: {reason}"], close: ["知道了", "Understood"],
  loading: ["正在打开…", "Opening…"], away: ["这项内容尚未同步到这台设备。连接同步后会自动出现。", "This item hasn’t synced to this device yet. It will appear automatically once synced."], unknown: ["找不到这一条。它可能已删除，或你没有查看权限。", "This item can’t be found. It may have been deleted, or you may not have permission to view it."],
  deleted: ["它已经删除，这里是它最后的内容。", "It has been deleted; this is what it said last."], failed: ["这一部分暂时无法显示。", "This section could not be displayed."],
  anyway: ["仍改成“{value}”", "Change it to {value}"], clearAnyway: ["仍然清空", "Clear it"],
  withWords: ["{name}，并写几句…", "{name} with a few words…"], gone: ["现在不能这样做了，因为它的状态已经变化。", "This can’t be done any more, because its state has changed."], moved: ["这一行已经变了，请再看一次。", "This line has changed. Look at it again."],
  done: ["{says}，完成 {done} 个", "{says}, {done} done"], allDone: ["{says}，都完成了", "{says}, all done"], counted: ["{name} {n}", "{name} {n}"], more: ["另 {n} 项信息", "{n} more facts"], oneMore: ["另 1 项信息", "1 more fact"], rest: ["其余内容", "Everything else"], up: ["上移", "Move up"], down: ["下移", "Move down"], next: ["下一条", "Next"], previous: ["上一条", "Previous"], nothing: ["还没有", "Nothing yet"],
  advanced: ["更多信息", "More details"], edited: ["编辑完了", "Done editing"], create: ["新建", "Create"], unfinished: ["“{title}”写到一半，还没有新建。", "{title} was begun and isn’t created yet."], untitled: ["没有标题的条目", "An item without a title"],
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
    const byId = new Map<string, Choice>(), options = (): readonly PickerOption[] => {
      const all = [...choices()], had = chosen().filter(value => !all.some(one => idOf(one.value) === idOf(value))).map(value => ({ value, title: this.source.nameOf(name, value) }) as Choice);
      return [...had, ...all].map(one => {
        byId.set(idOf(one.value), one);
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
        const one = byId.get(option.id)!, had = chosen().some(each => idOf(each) === option.id), target = snap();
        const take = () => one.make !== undefined && !had ? this.source.make(name, one.make, event, held?.seen) : pick(one.value, had, event);
        if (!held) {
          void Promise.resolve(take()).then(ok => { if (ok !== false) shut(target); });
          return;
        }
        void this.apply(name, take, held, () => shut(target));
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
    const hasMake = !field.chosen && (control === "words" || (control === "one" || control === "line") && this.source.mayMake(name));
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
      { held, ...(!field.chosen && this.source.mayMake(name) && { make: (words, event, key) => this.source.make(name, words, event, held.seen, key) }) });
    if (control === "many" || control === "words") {
      return this.picks(name, label, () => this.source.choices(name), () => (value() as readonly unknown[] | undefined) ?? [], (one, had, event) => this.commit(name, had ? { remove: [one] } : { add: [one] }, event), close,
        { multiple: true, held, ...(control === "words" && !field.chosen && { make: (words: string, event: Event) => this.commit(name, { add: [words] }, event) }) });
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
      if (part?.data.edit || this.source.data.fields[name]?.in === "text") return { id: `detail.${name}`, label: part?.data.edit ? pair(part.data.edit) : label, onPress: () => this.begin(name) };
      return { id: `detail.${name}`, label, onPress: (from: From) => popover({ title: label, head: "heard", draw: close => part ? add(part, close) : this.opened(name, close) })(from) };
    }), ...more]) });
  }
  begin(_name?: string): void {}
  offers(name: string, parts: readonly Part[]): boolean {
    const field = this.source.data.fields[name], add = parts.find(part => part.name === name)?.data.add;
    if (parts.some(part => part.name === name && part.data.edit)) return true;
    if (add?.notes || !field?.chosen && (add?.typed || !add && field && !["one", "many", "line"].includes(controlOf(field.type)) || field && this.source.mayMake(name))) return true;
    return this.source.choices(name).length > 0;
  }
  draft(field: string): readonly [string, ...string[]] { const { stay } = this.screen.desk.ports; return ["detail", this.#owner, stay.workspace.name, this.source.key, field]; }
}

/** To add to the centre is the one act of an item, as long as no step is the next. */
function mainOf(page: Page): Part | undefined {
  const now = page.now.value;
  return now?.fate === "here" && !now.next ? page.parts.find(({ name, data }) => data.place === "centre" && data.add && page.may(name)) : undefined;
}
function arrangedOf(page: Page, drafts?: ReadonlyMap<string, SavedDraft>, focused?: ReadonlySet<string>, begun?: ReadonlySet<string>) {
  const values = shownOf(page.now.value)?.values ?? {};
  const filled = new Set(page.parts.filter(({ name, data }) => {
    if (drafts?.has(`add:${name}`)) return true;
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
    return item ? h(ItemLink, { title, to: kindOf(item), bare: true, onOpen: beside => { this.go(item, beside); } }) : [`“${title}”`, title];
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
    if (field.literal) return h(Native, { key: `${page.key}:${name}:${base.revision}`, mount: (element: HTMLElement) => { element.textContent = base.text; } });
    if (this.otherAccount || !field.write || !page.may(name)) return h(Native, { key: `${page.key}:${name}:${this.otherAccount ? "other:" : ""}${base.revision}`, mount: (element: HTMLElement, life: Life) => { screen.writing(life).show(element, { text: base.text, shape }); } });
    return h(Native, { key: `${page.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const kept = screen.writing(life).text(element, {
        shape, get label() { return screen.say(label); }, draft: this.draft(name), base, get hint() { return hint ? screen.say(pair(hint)) : ""; },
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
      if (this.#begun.peek().has(name) && !base.text) kept.edit();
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

  /** `listed`: in a row, where a day is written the short way of every list. */
  lineWords(line: Line, { linked = false, listed = false } = {}): Words {
    return fill(pair(line.words), Object.fromEntries(Object.entries(line.with ?? {}).flatMap(([name, one]) => typeof one === "object" && "item" in one ? [[name, linked ? [`{${name}}`, `{${name}}`] as const : one.title]] : [[name, typeof one !== "object" || "zh" in one ? one : "at" in one ? momentOf(one.at) : "day" in one ? inside(listed ? dayWords(one.day) : both(language => formatDay(one.day, language)))! : this.authorName(one)]])));
  }
  line(line: Line, at: number): Child {
    const read = line.read;
    if (read && this.page.parts.some(part => part.name === history.id)) return h(AlertBar, { key: `line:${at}`, text: this.lineWords(line), exits: [{
      label: ["阅读全文", "Read all"], onPress: () => { this.historyAt.value = { act: read }; this.#unfolded.value = history.id; },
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
  steps(add: Child): Child {
    const now = this.page.now.value;
    if (now?.fate !== "here") return undefined;
    const main = this.main();
    return h(ActionRow, { label: words.doable },
      main && h(Button, { key: "main", icon: "plus", label: pair(main.data.add!.name), tone: "main", onPress: () => { this.begin(); } }),
      ...this.offered(now.steps).map(step => h(Button, { key: step.id, icon: step.icon, label: pair(step.name), tone: step.id === now.next ? "main" : "quiet", onPress: (from: From) => this.take(step, from) })),
      add,
      this.rare().length > 0 && h(UnfoldingAction, { key: "all", icon: "ellipsis", words: "icon", label: words.all, onPress: menu(() => this.rare()) }));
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
      facts: [{ id: "under", name: words.facts, width: 168, end: true, draw: row => row.under ? this.lineWords(row.under, { listed: true }) : null }],
      sign: row => row.tick?.step && page.writable ? h(UnfoldingAction, { icon: row.tick.done ? "circle-check" : "circle", words: "icon", label: pair(row.tick.step.name), onPress: (from: From) => this.take(row.tick!.step!, from) }) : row.mark && h(StateMark, { state: row.mark, words: "hidden" }),
      after: row => row.mark && row.tick?.step && !["todo", "done"].includes(row.mark) ? h(StateMark, { state: row.mark }) : null,
      onOpen: (row, beside) => row.item ? this.go(row.item.key, beside) : row.to ? this.go(row.to) : row.path && this.screen.ui.notes?.show(row.path),
    };
    this.#lists.set(name, found);
    return found;
  }
  add(part: Part, close: () => void): Child {
    const { page } = this, { data, name } = part, can = data.add as { readonly typed?: unknown; readonly chosen?: unknown; readonly notes?: unknown }, slot = `add:${name}`;
    if (can.notes) {
      const info = part.code?.notes?.(page.key, page.stay);
      const closeSlip = close as unknown as Parameters<typeof notes>[1];
      return notes({
        label: data.add!.name,
        linked: info?.linked ?? (() => (page.rows[name]?.peek() ?? []).flatMap(row => row.path ? [row.path] : [])),
        ...(info?.archived && { archived: info.archived }),
        ...(info?.most !== undefined && { most: info.most }),
        onApply: (paths, event) => page.add(name, { paths }, event),
      }, closeSlip);
    }
    if (can.chosen && !can.typed) {
      const closeSlip = close as unknown as { (): void; hold?: (check: (go: () => void, why: string, event?: Event) => boolean) => () => void };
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
          if (closeSlip.hold) life.own(closeSlip.hold((_go, why, event) => {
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
      hold: () => {
        const next = new Set(this.openSlips.peek());
        next.add(slot);
        this.openSlips.value = next;
        const held = this.hold(name);
        const existing = this.drafts.get(slot);
        if (existing) {
          held.draft = { revision: existing.revision, text: existing.text };
          if (!this.asked[name]!.peek()) this.asked[name]!.value = existing.text;
        }
        return held;
      },
      onLeave: () => {
        const next = new Set(this.openSlips.peek());
        next.delete(slot);
        this.openSlips.value = next;
      },
      draw: held => this.captureSlip(slot, null, "", true, inner(held), this.asked[name], held),
    });
  }
  mark(name: string): Child {
    return h(Native, { key: "mark", mount: (element: HTMLElement, life: Life) => {
      element.dataset["part"] = name;
      life.effect(() => { void this.screen.desk.atTurn.value; if (this.screen.desk.at.value?.split("/")[0] === name) element.scrollIntoView({ block: "center" }); });
    } });
  }
  /** What a word of the folded line says about its part. */
  says({ name, data }: Part): Words {
    if (this.restoredDraft(`add:${name}`)) return fill(words.draftFold, { name: pair(data.name) });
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

  folds(): readonly Fold[] {
    const { page } = this, shown = shownOf(page.now.value), { folded, facts, advanced } = this.arranged.value, lines = shown?.lines.slice(1) ?? [], n = facts.length + lines.length;
    const hasPrivacy = this.workspace === "team" && Boolean(shown?.private || shown?.privateCopy);
    return [
      ...folded.map(name => page.parts.find(part => part.name === name)!).map(part => ({ id: part.name, says: this.says(part), waits: part.data.waits && (page.rows[part.name]?.value ?? []).some(row => row.tick && !row.tick.done), draw: () => this.part(part) })),
      ...n + advanced.length > 0 || hasPrivacy ? [{ id: "facts", says: n > 1 ? fill(words.more, { n }) : n ? words.oneMore : words.advanced, draw: () => [...lines.map((line, at) => this.line(line, at + 1)), this.facts(facts), this.facts(advanced, words.advanced), this.#privacy(shown)] }] : [],
    ];
  }
  part(part: Part): Child {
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
    const pendingAdd = data.add?.typed && page.may(name) ? this.restoredDraft(`add:${name}`) : undefined, rows = page.rows[name]!.value ?? [], whole = page.wholes[name]!.value, adds = data.add && page.may(name) && this.main() !== part ? data.add : null;
    return [
      this.mark(name), pendingAdd && sentence(words.draftAddActs, {
        field: pair(data.add!.name),
        text: asWritten(pendingAdd.text),
        add: h(Button, { label: words.add, onPress: async ({ event }: From) => { if (await page.add(name, { words: pendingAdd.text, ...(pendingAdd.sending && { key: pendingAdd.sending }) }, event)) this.drafts.clear(`add:${name}`, pendingAdd); } }),
        discard: h(Button, { label: words.discard, onPress: () => { this.drafts.clear(`add:${name}`, pendingAdd); } }),
      }, "side"),
      (rows.length > 0 || data.place === "folded") && list({ ...this.rows(part), rows }),
      (adds || whole) && h(ActionRow, { key: "add", label: pair(data.name) },
        adds && h(Button, { key: "add", icon: "plus", label: pair(adds.name), onPress: popover({ title: pair(adds.name), head: "heard", draw: close => this.add(part, close) }) }),
        whole && h(Button, { key: "whole", label: pair(whole.name), onPress: () => this.leaveFor(whole) })),
    ];
  }

  keptAfterDelete(now: ItemNow): Child {
    if (now.fate !== "here") return null;
    const kept = now.open.find((one): one is Extract<Open, { readonly is: "deleted-unseen" }> => one.is === "deleted-unseen");
    if (!kept) return null;
    const del = now.steps.find(step => step.id === "delete");
    const who = authorLabel(this.#author(kept.wrote)), at = writtenAt(kept.wrote);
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
    const { words: said, centre, add } = this.arranged.value, main = this.main(), editing = this.editing(), sign = h(StateMark, { state: shown.state.mark, words: "none" });
    const editableState = !shown.state.whole && this.states().length ? h(EditableWord, { name: words.state, value: pair(shown.state.words), sign, change: { turn: menu(() => this.states()) as never } }) : null;
    const stateCell: Child | Words = this.workspace === "team" && shown.private
      ? [editableState ?? sentence(pair(shown.state.words), {}), h(Chip, { key: "private", icon: "lock", label: pair(privateWords.onlyForMe) })]
      : editableState ?? pair(shown.state.words);
    const hiddenDrafts = this.otherAccount && (this.drafts.entries.value.size > 0 || page.writing);
    return [
      hiddenDrafts && h(AlertBar, { key: "account-switched", tone: "warn", text: words.accountSwitched }),
      this.sentence(said, stateCell, this.where()),
      now.fate === "deleted" ? this.gone(now) : shown.lines.slice(0, 1).map((line, at) => this.line(line, at)),
      this.keptAfterDelete(now),
      this.rivals(),
      this.troubles(),
      ...centre.map(name => this.part(page.parts.find(part => part.name === name)!)),
      page.report.value && this.line(page.report.value, -1),
      page.question.value ? this.question() : editing ? h(ActionRow, { key: "editing", label: words.doable }, h(Button, { tone: "main", icon: "check", label: words.edited, onPress: () => { this.finish(editing); } })) : main && this.#typing.value === main.name ? this.typing(main) : this.steps(this.adds(add, page.parts, (part, close) => this.add(part, close), this.moves(false))),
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
  readonly #privateOn: State<boolean>;

  constructor(screen: Screen, blank: Blank, life: Life) {
    const { stay } = blank;
    super(screen, {
      data: blank.data, key: blank.key, stay, values: () => blank.values.value, seen: () => null, change: (name, value) => blank.change(name, value), may: name => blank.may(name), mayMake: name => blank.mayMake(name), make: (name, words, event, _seen, key) => blank.make(name, words, event, key),
      choices: name => blank.code.choices(name, null, stay, blank.privateLocked ? { ...blank.values.peek(), private: true } : blank.values.peek()), nameOf: (name, value) => blank.code.nameOf(name, value, stay),
      problem: () => { const found = blank.trouble.peek(); return found ? { says: found, changed: false } : null; }, forget: () => { blank.trouble.value = null; },
    }, stay.workspace.kind, life, Object.keys(blank.data.parts));
    this.blank = blank;
    this.#privateOn = state(Boolean(blank.values.peek()["private"] || blank.privateLocked));
    life.effect(() => { this.#privateOn.value = Boolean(blank.values.value["private"] || blank.privateLocked); });
    blank.fields = this.drafts;
    let warning: Name | null = null;
    life.effect(() => {
      const failed = this.drafts.failed.value;
      if (warning && blank.trouble.peek() === warning) blank.trouble.value = null;
      warning = null;
      if (!failed) return;
      const field = this.nameOf(failed.replace(/^add:/, ""));
      warning = { zh: `${field[0]}：这台设备存不下草稿。请先腾出空间或复制刚写的内容。`, en: `${field[1]}: the draft could not be saved on this device. Free space or copy what you typed.` };
      blank.trouble.value = warning;
    });
    let had: HTMLElement | null = null;
    life.effect(() => {
      const held = blank.busy.value, element = this.form?.layer.element;
      if (!element) return;
      if (held) had = element.ownerDocument.activeElement as HTMLElement | null;
      element.toggleAttribute("inert", held);
      if (!held && had?.isConnected) had.focus({ preventScroll: true });
    });
  }

  override recordDraft(slot: string, raw: string, base: DraftBase | null, seen?: DraftTarget | null): DraftSeen | null {
    const saved = super.recordDraft(slot, raw, base, seen);
    if (this.drafts.get(slot)) void this.blank.keep();
    return saved;
  }
  typing(name: string, shape: "line" | "long", hint: Name | undefined): Child {
    const { blank, screen } = this, label = this.nameOf(name);
    return h(Native, { key: `${blank.key}:${name}`, mount: (element: HTMLElement, life: Life) => {
      const field = screen.writing(life).field(element, {
        get label() { return screen.say(label); }, get hint() { return screen.say(hint ? pair(hint) : label); },
        text: String(blank.values.peek()[name] ?? ""), onInput: () => { blank.change(name, field.text); },
        ...(shape === "line" ? { shape, onSubmit: () => { this.#text?.focus(); } } : { shape }),
      });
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
  get #hasDraftContent(): boolean {
    return this.blank.touched || this.drafts.entries.value.size > 0 || Object.values(this.asked).some(q => q.value.trim().length > 0) || Object.values(this.blank.values.value).some(hasValue);
  }
  heading(): Child {
    if (this.otherAccount && this.#hasDraftContent) return sentence(pair(this.blank.data.creates!.name), {});
    const [name] = Object.entries(this.blank.data.fields).find(([, field]) => field.in === "title")!;
    return this.typing(name, "line", this.blank.data.creates!.asks);
  }
  tools(): readonly ToolbarAction[] { return []; }
  create(event: unknown): Promise<unknown> {
    if (this.otherAccount) return Promise.resolve(null);
    const { blank } = this;
    for (const [name, field] of Object.entries(blank.data.fields)) {
      if (!blank.may(name)) continue;
      const control = controlOf(field.type);
      if (field.make && (control === "one" || control === "line")) {
        const slot = `add:${name}`;
        const raw = (this.asked[name]?.peek() || this.drafts.get(slot)?.text || "").trim();
        if (raw) {
          blank.trouble.value = {
            zh: words.unconfirmedMake[0].replace("{field}", this.nameOf(name)[0]).replace("{text}", raw),
            en: words.unconfirmedMake[1].replace("{field}", this.nameOf(name)[1]).replace("{text}", raw),
          };
          return Promise.resolve(null);
        }
        continue;
      }
      if (control === "words") {
        const slot = `add:${name}`;
        const draft = this.drafts.get(slot);
        const raw = (this.asked[name]?.peek() || draft?.text || "").trim();
        if (raw) {
          blank.change(name, { add: [raw] });
          this.asked[name]!.value = "";
          if (draft) this.drafts.clear(slot, { revision: draft.revision, text: draft.text });
        }
        continue;
      }
      if (control === "number") {
        const draft = this.drafts.get(name);
        const raw = draft?.text.trim() ?? "";
        if (draft && raw) {
          const invalid = this.plainSchema(field.type).validate(raw);
          if (invalid) {
            blank.trouble.value = { zh: invalid[0], en: invalid[1] };
            return Promise.resolve(null);
          }
          blank.change(name, Number(raw));
          this.drafts.clear(name, { revision: draft.revision, text: draft.text });
        }
        continue;
      }
      if (control === "day") {
        const draft = this.drafts.get(name);
        const raw = draft?.text.trim() ?? "";
        if (draft && raw) {
          const parsed = parseNaturalDate(raw);
          const day = parsed && "value" in parsed ? parsed.value : null;
          if (!day) {
            blank.trouble.value = {
              zh: words.invalidDay[0].replace("{field}", this.nameOf(name)[0]).replace("{text}", raw),
              en: words.invalidDay[1].replace("{field}", this.nameOf(name)[1]).replace("{text}", raw),
            };
            return Promise.resolve(null);
          }
          blank.change(name, day);
          this.drafts.clear(name, { revision: draft.revision, text: draft.text });
        }
      }
    }
    return this.screen.desk.create(this.blank, event);
  }

  body(): Child {
    if (this.otherAccount && this.#hasDraftContent) {
      return h(AlertBar, { key: "account-switched", tone: "warn", text: words.accountSwitched });
    }
    const { blank, screen } = this, { creates, fields, parts, kind } = blank.data, values = blank.values.value, workspace = this.workspace, states = creates!.states;
    const arranged = arrange(blank.data, {}, values, new Set(), name => blank.may(name), workspace);
    const hasFieldDraft = (name: string) => this.hasDraft(name) || this.hasDraft(`add:${name}`) || this.focusedRestored.value.has(name);
    const draftFacts = arranged.add.filter(name => hasFieldDraft(name) && fields[name]?.in === "facts");
    const facts = [...arranged.facts, ...draftFacts], add = arranged.add.filter(name => !draftFacts.includes(name)), said = arranged.words;
    const path = Object.entries(fields).filter(([, field]) => field.in === "path").map(([name]) => name);
    const at = states ? String(values[states.field] ?? states.normal) : "", waits = screen.desk.waiting.value.filter(one => one.key !== blank.key).at(-1), trouble = blank.trouble.value;
    const stateWord = states && h(EditableWord, { name: words.state, value: pair(states.options[at]!), change: { turn: menu(() => Object.entries(states.options).map(([id, name]) => ({ id: `detail.state.${id}`, label: pair(name), checked: id === at, onPress: () => { blank.change(states.field, id); } }))) as never } });
    return [
      waits && h(AlertBar, { key: "waits", text: fill(words.unfinished, { title: waits.title ? asWritten(waits.title) : words.untitled }), exits: [{ label: words.goOn, onPress: () => screen.desk.resume(waits.key) }, { label: words.discard, onPress: () => screen.desk.forget(waits.key) }] }),
      this.sentence(said, stateWord),
      this.facts([...path.filter(name => hasValue(values[name]) || hasFieldDraft(name)), ...facts]),
      ...Object.entries(parts).filter(([name, part]) => part.as === "text" && blank.may(name)).map(([name, part]) => this.typing(name, "long", part.empty)),
      workspace === "team" && creates?.private && h(Switch, {
        key: "private", label: pair(privateWords.onlyForMe), on: this.#privateOn,
        ...(blank.privateLocked ? { locked: pair(privateWords.parentLocked) } : { onChange: (next: boolean) => { blank.change("private", next); } }),
        ...(!blank.code.hasPrivate?.(blank.stay) && { note: pair(privateWords.firstNote) }),
      }),
      trouble && h(AlertBar, { key: "trouble", tone: "crit", text: pair(trouble), ...(blank.overrules.value && { exits: [{ label: pair(blank.overrules.value), onPress: ({ event }: From) => screen.desk.create(blank, event, true) }] as const }) }),
      h(ActionRow, { key: `${kind}:foot`, label: words.doable },
        h(Button, { key: "create", tone: "main", label: words.create, ...(blank.missing && { blocked: pair(creates!.missing) }), onPress: (from: From) => this.create(from.event) }),
        this.adds([...path.filter(name => !hasValue(values[name])), ...add], [], () => undefined)),
    ];
  }
}
export const sentOf = (saved: Saved, say: (words: Words) => string) => "failed" in saved ? { failed: say(pair(saved.failed)) } : saved;
