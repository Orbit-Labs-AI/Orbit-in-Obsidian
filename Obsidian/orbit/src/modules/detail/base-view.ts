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
import { buildFactRow } from "./row.ts";
import { controlOf, hasValue, nameOfField } from "./rules.ts";
import type { Screen } from "./screen.ts";

type Empty = Record<string, never>;
export type DetailForm = Form<Empty>;
export type CloseSlip = Parameters<typeof notes>[1];

export const pair = ({ zh, en }: Name): Words => [zh, en];
/** One of several choices, or a day such as Today, as it stands in the middle of a sentence. */
export const inside = (words: Words | undefined): Words | undefined => words && [words[0], /^(?:[A-Z][a-z]+$|(?:Today|Tomorrow|Yesterday)\b)/.test(words[1]) ? words[1][0]!.toLowerCase() + words[1].slice(1) : words[1]];
export const both = (make: (language: "zh" | "en") => string): Words => [make("zh"), make("en")];
export const idOf = (value: unknown): string => typeof value === "string" ? value : value && typeof value === "object" && "key" in value ? String(value.key) : JSON.stringify(value ?? "");
export const text = (value: unknown): string => value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);

export const words = {
  state: ["状态", "State"], add: ["添加", "Add"], all: ["全部操作", "All actions"], doable: ["可以做的事", "What can be done"], facts: ["信息", "Facts"],
  refused: ["{field}未修改：{reason}", "{field} was not changed: {reason}"], stepRefused: ["操作未完成：{reason}", "Action could not be completed: {reason}"], close: ["知道了", "Understood"],
  loading: ["正在打开…", "Opening…"], away: ["这项内容尚未同步到这台设备。连接同步后会自动出现。", "This item hasn’t synced to this device yet. It will appear automatically once synced."], unknown: ["找不到这一条。它可能已删除，或你没有查看权限。", "This item can’t be found. It may have been deleted, or you may not have permission to view it."],
  deleted: ["它已经删除，这里是它最后的内容。", "It has been deleted; this is what it said last."], failed: ["这一部分暂时无法显示。", "This section could not be displayed."],
  anyway: ["仍改成“{value}”", "Change it to {value}"], clearAnyway: ["仍然清空", "Clear it"],
  withWords: ["{name}，并写几句…", "{name} with a few words…"], gone: ["现在无法执行这项操作，因为它的状态已有修改。", "This action is no longer available because its state has changed."], moved: ["这一行已有修改，请重新查看。", "This row has changed. Check it again."],
  done: ["{says}，完成 {done} 个", "{says}, {done} done"], allDone: ["{says}，都完成了", "{says}, all done"], counted: ["{name} {n}", "{name} {n}"], more: ["另 {n} 项信息", "{n} more facts"], oneMore: ["另 1 项信息", "1 more fact"], rest: ["其余内容", "Everything else"], up: ["上移", "Move up"], down: ["下移", "Move down"], next: ["下一条", "Next"], previous: ["上一条", "Previous"], nothing: ["还没有", "Nothing yet"],
  advanced: ["更多信息", "More details"], edited: ["编辑完了", "Done editing"], create: ["新建", "Create"], unfinished: ["“{title}”写到一半，还没有新建。", "{title} was begun and isn’t created yet."], untitled: ["没有标题的条目", "An item without a title"],
  goOn: ["接着写", "Go on with it"], discard: ["丢弃", "Throw it away"], elsewhere: ["归到别处", "Put it elsewhere"], belongs: ["归到项目或任务", "Put it in a project or task"], where: ["所属位置", "Location"], out: ["移出“{title}”", "Take it out of {title}"],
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

export interface Held { readonly value: unknown; readonly typed: State<string>; readonly seen: Seen | null; readonly problem: State<Words | null>; draft: DraftTarget | null }
export const Opened = component({
  id: "detail-opened", name: ["打开时的样子", "What stood there when it opened"], purpose: ["记住浮卡打开时显示的值和版本，选择据此提交。", "Remembers the value and version shown when a popover opened, so the choice is submitted against them."],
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

export function afterFieldUpdate(el: HTMLElement, life: Life, run: () => void): void {
  el.ownerDocument.defaultView?.queueMicrotask(() => { if (!life.ended) run(); });
}

export abstract class View {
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
  readonly narrow = state(false);
  form: DetailForm | null = null;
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
  isPhone(): boolean { return this.form?.layer.hands.value.form === "phone"; }
  isCompact(): boolean { return this.isPhone() || this.narrow.value; }
  protected rowAction(_name: string): ToolbarAction | undefined { return undefined; }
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
  factRow(said: Name, stateProp: Property | null, whereProp: Property | null, lines: readonly Line[] = [], lineWords?: (line: Line) => Words, extra: readonly Property[] = []): { readonly child: Child; readonly attached: ReadonlySet<string> } {
    return buildFactRow({
      fields: this.source.data.fields,
      workspace: this.workspace,
      me: this.source.stay.me,
      compact: this.isCompact(),
      language: this.screen.ui?.host?.language?.value ?? "en",
      factsLabel: words.facts,
      values: () => this.source.values(),
      may: name => this.source.may(name),
      whyNot: name => this.source.whyNot?.(name),
      nameOf: name => this.nameOf(name),
      said: (name, value) => this.said(name, value),
      labelOf: (name, value) => this.source.nameOf(name, value),
      opened: (name, close) => this.opened(name, close),
      rowAction: name => this.rowAction(name),
      restoredFieldLine: (name, named) => this.restoredFieldLine(name, named),
      measure: (host, life) => {
        const check = () => { const w = host.clientWidth; if (w > 0) this.narrow.value = w <= 420; };
        check();
        life.own(life.size(host, check));
      },
    }, said, stateProp, whereProp, lines, lineWords, extra);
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
  adds(names: readonly string[], parts: readonly Part[], add: (part: Part, close: CloseSlip) => Child, more: readonly MenuLine[] = [], iconOnly = false): Child {
    if (names.length + more.length === 0) return null;
    const label = this.source.data.addLabel ? pair(this.source.data.addLabel) : words.add;
    const onPress = menu(() => [...names.filter(name => this.offers(name, parts)).map(name => {
      const part = this.source.data.fields[name] && this.source.data.fields[name].in !== "rows" ? undefined : parts.find(one => one.name === name), itemLabel = part?.data.add ? pair(part.data.name) : this.nameOf(name);
      if (part?.data.edit || this.source.data.fields[name]?.in === "text") return { id: `detail.${name}`, label: part?.data.edit ? pair(part.data.edit) : itemLabel, onPress: () => this.begin(name) };
      return { id: `detail.${name}`, label: itemLabel, onPress: (from: From) => popover({ title: itemLabel, head: "heard", draw: close => part ? add(part, close) : this.opened(name, close) })(from) };
    }), ...more]);
    return iconOnly ? h(UnfoldingAction, { key: "add", icon: "plus", words: "icon", label, onPress }) : h(Button, { key: "add", icon: "plus", label, onPress });
  }
  begin(_name?: string): void {}
  offers(name: string, parts: readonly Part[]): boolean {
    const field = this.source.data.fields[name], add = parts.find(part => part.name === name)?.data.add;
    if (parts.some(part => part.name === name && part.data.edit)) return true;
    if (add?.typed || add?.notes || !add && field && !["one", "many", "line"].includes(controlOf(field.type)) || field && this.source.mayMake(name)) return true;
    return this.source.choices(name).length > 0;
  }
  draft(field: string): readonly [string, ...string[]] { const { stay } = this.screen.desk.ports; return ["detail", this.#owner, stay.workspace.name, this.source.key, field]; }
}

export const sentOf = (saved: Saved, say: (words: Words) => string) => "failed" in saved ? { failed: say(pair(saved.failed)) } : saved;
